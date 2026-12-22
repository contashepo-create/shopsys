/**
 * التقارير المالية العالمية (أمر المالك: «أين قائمة الدخل والموازنة ودفتر الأستاذ…»):
 * مشتقة من اليومية المرئية؛ تختلف طريقة عرض النطاق والاستبعادات بين التقارير، ولا يثبت ذلك صحة البيانات:
 * ① ميزان المراجعة  ② قائمة الدخل (ربح/خسارة)  ③ المركز المالي (الميزانية)
 * ④ دفتر الأستاذ العام (حركة حساب برصيد جارٍ)  ⑤ التدفق النقدي (نقدية/سيولة)
 * ⑥ تقرير الضريبة (ض.ق.م مخرجات/مدخلات/صافي)
 * نواة خالصة — أموال صحيحة (Minor)، بلا واجهات.
 */
import type { Minor } from './money.ts'
import { STANDARD_COA, accountBalance, type AccountRootType, type JournalEntry } from './ledger.ts'
import { closingMechanismIds, isValidFiscalDate } from './fiscal.ts'
import { eliminatePairedInterBranchLines, INTERBRANCH_PAYABLE, INTERBRANCH_RECEIVABLE, pairedInterBranchTransferGroups } from './branchAccounting.ts'
import { economicRootEntryResolver, economicSourceResolver } from './journalSource.ts'
import { classifyVatSides, isCustodyInputVatOrigin, reversalHopsOf, vatBoxOf, vatSourceLabel, type VatBox } from './vatClassification.ts'

export interface FinPeriod {
  from: string // YYYY-MM-DD شامل
  to: string // YYYY-MM-DD شامل
}

const inP = (date: string, p: FinPeriod) => date >= p.from && date <= p.to
const beforeP = (date: string, p: FinPeriod) => date < p.from

/** اسم الحساب: الشجرة القياسية أو خزائن مخصصة عبر extraNames */
const nameOf = (code: string, extraNames?: Record<string, string>) =>
  extraNames?.[code] ?? STANDARD_COA.find((a) => a.code === code)?.nameAr ?? code

const rootOf = (code: string): AccountRootType => {
  const acc = STANDARD_COA.find((a) => a.code === code)
  if (acc) return acc.rootType
  // خزائن مخصصة 11xx = أصول؛ وإلا حسب أول رقم
  const c = code[0]
  return c === '1' ? 'assets' : c === '2' ? 'liabilities' : c === '3' ? 'equity' : c === '4' ? 'revenue' : 'expenses'
}

/* ─── ① ميزان المراجعة ─── */

export interface TrialBalanceRow {
  code: string
  nameAr: string
  rootType: AccountRootType
  debitMinor: Minor
  creditMinor: Minor
}

export interface TrialBalance {
  rows: TrialBalanceRow[]
  totalDebitMinor: Minor
  totalCreditMinor: Minor
  balanced: boolean
}

export function trialBalance(journal: readonly JournalEntry[], p: FinPeriod, extraNames?: Record<string, string>): TrialBalance {
  const t = new Map<string, { d: Minor; c: Minor }>()
  // Pair only entries visible by the report cutoff; a future counterpart must not
  // erase a historical clearing balance. Entries before p.from can still pair.
  for (const e of eliminatePairedInterBranchLines(journal.filter(entry => entry.date <= p.to))) {
    if (!inP(e.date, p)) continue
    for (const l of e.lines) {
      const cur = t.get(l.accountCode) ?? { d: 0, c: 0 }
      cur.d += l.debit; cur.c += l.credit
      t.set(l.accountCode, cur)
    }
  }
  const rows: TrialBalanceRow[] = [...t.entries()]
    .map(([code, v]) => ({ code, nameAr: nameOf(code, extraNames), rootType: rootOf(code), debitMinor: v.d, creditMinor: v.c }))
    .filter((r) => r.debitMinor !== 0 || r.creditMinor !== 0)
    .sort((a, b) => a.code.localeCompare(b.code))
  const totalDebitMinor = rows.reduce((a, r) => a + r.debitMinor, 0)
  const totalCreditMinor = rows.reduce((a, r) => a + r.creditMinor, 0)
  return { rows, totalDebitMinor, totalCreditMinor, balanced: totalDebitMinor === totalCreditMinor }
}

/* ميزان دفتر الخام بالمجاميع والأرصدة: لا يحذف معاملات بين الفروع. لا يغير
   trialBalance المستخدم داخلياً في التقارير الأخرى، ولا يمثل قائمة توحيد. */
export interface TrialBalanceDetailRow {
  code: string
  nameAr: string
  openingDebitMinor: Minor
  openingCreditMinor: Minor
  movementDebitMinor: Minor
  movementCreditMinor: Minor
  closingDebitMinor: Minor
  closingCreditMinor: Minor
}
export type TrialBalanceDetailAmounts = Omit<TrialBalanceDetailRow, 'code' | 'nameAr'>
export interface TrialBalanceDetail {
  rows: TrialBalanceDetailRow[]
  totals: TrialBalanceDetailAmounts
  openingBalanced: boolean
  movementBalanced: boolean
  closingBalanced: boolean
}

/** Valid calendar dates are essential: an inverted interval must not look like a balanced empty report. */
export function validFinancialPeriod(p: FinPeriod): boolean {
  return isValidFiscalDate(p.from) && isValidFiscalDate(p.to) && p.from <= p.to
}

export function trialBalanceDetail(journal: readonly JournalEntry[], p: FinPeriod, extraNames?: Record<string, string>): TrialBalanceDetail {
  if (!validFinancialPeriod(p)) throw new Error('فترة التقرير غير صالحة — راجع تاريخ البداية والنهاية')
  const accounts = new Map<string, { opening: Minor; debit: Minor; credit: Minor }>()
  for (const entry of journal) {
    if (entry.date > p.to) continue
    for (const line of entry.lines) {
      const row = accounts.get(line.accountCode) ?? { opening: 0, debit: 0, credit: 0 }
      if (entry.date < p.from) row.opening += line.debit - line.credit
      else { row.debit += line.debit; row.credit += line.credit }
      accounts.set(line.accountCode, row)
    }
  }
  const amounts = (opening: Minor, debit: Minor, credit: Minor): TrialBalanceDetailAmounts => {
    const closing = opening + debit - credit
    return { openingDebitMinor: Math.max(opening, 0), openingCreditMinor: Math.max(-opening, 0), movementDebitMinor: debit, movementCreditMinor: credit, closingDebitMinor: Math.max(closing, 0), closingCreditMinor: Math.max(-closing, 0) }
  }
  const rows = [...accounts.entries()].map(([code, value]) => ({ code, nameAr: nameOf(code, extraNames), ...amounts(value.opening, value.debit, value.credit) }))
    .filter(row => Object.values(row).some(value => typeof value === 'number' && value !== 0))
    .sort((a, b) => a.code.localeCompare(b.code))
  const totals: TrialBalanceDetailAmounts = { openingDebitMinor: 0, openingCreditMinor: 0, movementDebitMinor: 0, movementCreditMinor: 0, closingDebitMinor: 0, closingCreditMinor: 0 }
  for (const row of rows) for (const key of Object.keys(totals) as (keyof TrialBalanceDetailAmounts)[]) totals[key] += row[key]
  return { rows, totals, openingBalanced: totals.openingDebitMinor === totals.openingCreditMinor, movementBalanced: totals.movementDebitMinor === totals.movementCreditMinor, closingBalanced: totals.closingDebitMinor === totals.closingCreditMinor }
}

/* ─── ② قائمة الدخل ─── */

export interface IncomeStatementRow { code: string; nameAr: string; amountMinor: Minor }

/**
 * التكاليف المباشرة (تكلفة الإيراد) — لعرض «مجمل الربح» متعدد المراحل
 * (المقارنة العالمية: QuickBooks/Xero يعرضان Revenue → COGS → Gross Profit → OpEx → Net):
 * 5101 تكلفة البضاعة، 5105 تشغيل المعدات، 5106 مصاريف النقلات،
 * 5109 عمولات المحيلين، 5110 تكاليف مشروعات المقاولات — كلها مرتبطة بالإيراد مباشرة.
 */
const COST_OF_SALES_CODES = new Set(['5101', '5105', '5106', '5109', '5110'])

export interface IncomeStatement {
  revenues: IncomeStatementRow[]
  /** التكاليف المباشرة (تكلفة الإيراد) — مرحلة مجمل الربح */
  costOfSales: IncomeStatementRow[]
  /** المصروفات التشغيلية (كل ما ليس تكلفة مباشرة) */
  operatingExpenses: IncomeStatementRow[]
  /** كل المصروفات معاً (توافق خلفي) */
  expenses: IncomeStatementRow[]
  totalRevenueMinor: Minor
  totalCostOfSalesMinor: Minor
  grossProfitMinor: Minor // مجمل الربح = الإيرادات − التكاليف المباشرة
  totalOperatingExpenseMinor: Minor
  totalExpenseMinor: Minor
  netProfitMinor: Minor // موجب = ربح
}

export function incomeStatement(
  journal: readonly JournalEntry[],
  p: FinPeriod,
  extraNames?: Record<string, string>,
  options: { includeOpeningBalances?: boolean } = {},
): IncomeStatement {
  // قيود إقفال السنة وعواكسها (إعادة فتح) آلية عرض لا أداء — تُستثنى معاً
  // لتظل قائمة الدخل تعرض الأداء الحقيقي لأي فترة حتى بعد إقفال ثم إعادة فتح ثم إقفال جديد.
  // قيد الرصيد الافتتاحي يثبت أرصدة سابقة بتاريخ الإدخال، فلا يصير أداء الفترة؛
  // لكن المركز المالي يطلبه صراحةً لاحتساب الأرباح/الخسائر المدخلة ضمن الأرباح المرحلة.
  // لا يجوز لقيد أو رابط مستقبلي تغيير تفسير تقرير سابق لتاريخ قطعه.
  const visibleJournal = journal.filter(entry => entry.date <= p.to)
  const closingIds = closingMechanismIds(visibleJournal)
  const sourceOf = economicSourceResolver(visibleJournal)
  const openingRelatedIds = options.includeOpeningBalances
    ? null
    : new Set(visibleJournal.filter((entry) => sourceOf(entry) === 'opening').map((entry) => entry.id))
  const tb = trialBalance(visibleJournal.filter((e) => !closingIds.has(e.id) && (!openingRelatedIds || !openingRelatedIds.has(e.id))), p, extraNames)
  const revenues = tb.rows
    .filter((r) => r.rootType === 'revenue')
    .map((r) => ({ code: r.code, nameAr: r.nameAr, amountMinor: r.creditMinor - r.debitMinor }))
    .filter((r) => r.amountMinor !== 0)
  const expenses = tb.rows
    .filter((r) => r.rootType === 'expenses')
    .map((r) => ({ code: r.code, nameAr: r.nameAr, amountMinor: r.debitMinor - r.creditMinor }))
    .filter((r) => r.amountMinor !== 0)
  const costOfSales = expenses.filter((r) => COST_OF_SALES_CODES.has(r.code))
  const operatingExpenses = expenses.filter((r) => !COST_OF_SALES_CODES.has(r.code))
  const totalRevenueMinor = revenues.reduce((a, r) => a + r.amountMinor, 0)
  const totalCostOfSalesMinor = costOfSales.reduce((a, r) => a + r.amountMinor, 0)
  const totalOperatingExpenseMinor = operatingExpenses.reduce((a, r) => a + r.amountMinor, 0)
  const totalExpenseMinor = totalCostOfSalesMinor + totalOperatingExpenseMinor
  return {
    revenues, costOfSales, operatingExpenses, expenses,
    totalRevenueMinor, totalCostOfSalesMinor,
    grossProfitMinor: totalRevenueMinor - totalCostOfSalesMinor,
    totalOperatingExpenseMinor, totalExpenseMinor,
    netProfitMinor: totalRevenueMinor - totalExpenseMinor,
  }
}

/* ─── ③ المركز المالي (الميزانية) ─── */

export interface BalanceSheetRow { code: string; nameAr: string; amountMinor: Minor }

export interface BalanceSheet {
  assets: BalanceSheetRow[]
  /** الأصول المتداولة (11xx وكل خزينة مخصصة) — التبويب المعياري (IAS 1) */
  currentAssets: BalanceSheetRow[]
  /** الأصول غير المتداولة/الثابتة (12xx: أصول ومعدات ومجمع الإهلاك) */
  nonCurrentAssets: BalanceSheetRow[]
  totalCurrentAssetsMinor: Minor
  totalNonCurrentAssetsMinor: Minor
  liabilities: BalanceSheetRow[]
  equity: BalanceSheetRow[]
  retainedEarningsMinor: Minor // أرباح مرحلة + نتيجة الفترة (تغلق قائمة الدخل هنا)
  totalAssetsMinor: Minor
  totalLiabilitiesEquityMinor: Minor
  balanced: boolean
}

/** هل الحساب أصل غير متداول؟ الشجرة القياسية فرع 12، والمخصصة بالبادئة 12 */
const isNonCurrentAsset = (code: string): boolean => {
  const acc = STANDARD_COA.find((a) => a.code === code)
  return acc ? acc.parentCode === '12' : code.startsWith('12')
}

/** المركز المالي «حتى تاريخ» — تراكمي من أول قيد حتى نهاية الفترة */
export function balanceSheet(journal: readonly JournalEntry[], asOf: string, extraNames?: Record<string, string>): BalanceSheet {
  const p: FinPeriod = { from: '0000-01-01', to: asOf }
  const tb = trialBalance(journal, p, extraNames)
  const pick = (root: AccountRootType) =>
    tb.rows
      .filter((r) => r.rootType === root)
      .map((r) => ({ code: r.code, nameAr: r.nameAr, amountMinor: accountBalance(root, r.debitMinor, r.creditMinor) }))
      .filter((r) => r.amountMinor !== 0)
  const assets = pick('assets')
  const currentAssets = assets.filter((r) => !isNonCurrentAsset(r.code))
  const nonCurrentAssets = assets.filter((r) => isNonCurrentAsset(r.code))
  const liabilities = pick('liabilities')
  const equity = pick('equity')
  // تضمين أرصدة حسابات الإيراد/المصروف الافتتاحية هنا فقط لمعادلة حقوق الملكية
  // المقابلة لقيد رأس المال؛ قائمة الدخل الظاهرة تستبعدها كأرصدة سابقة.
  const inc = incomeStatement(journal, p, extraNames, { includeOpeningBalances: true })
  // ما أُقفل رسمياً في 3102 صار ضمن حقوق الملكية أعلاه — يُطرح من نتيجة الفترة الجارية.
  // يحسب صافي آلية الإقفال كاملة (قيود الإقفال + عواكسها): الأصلي المعكوس يلغيه عكسه
  // تلقائياً فيبقى الصافي صحيحاً حتى بعد إعادة فتح وإقفال جديد
  const visibleJournal = journal.filter(entry => entry.date <= asOf)
  const closingIds = closingMechanismIds(visibleJournal)
  const closedNetMinor = visibleJournal
    .filter((e) => closingIds.has(e.id))
    .reduce((a, e) => a + e.lines.filter((l) => l.accountCode === '3102').reduce((x, l) => x + l.credit - l.debit, 0), 0)
  const retainedEarningsMinor = inc.netProfitMinor - closedNetMinor
  const totalAssetsMinor = assets.reduce((a, r) => a + r.amountMinor, 0)
  const totalLiabilitiesEquityMinor =
    liabilities.reduce((a, r) => a + r.amountMinor, 0) + equity.reduce((a, r) => a + r.amountMinor, 0) + retainedEarningsMinor
  return {
    assets, currentAssets, nonCurrentAssets,
    totalCurrentAssetsMinor: currentAssets.reduce((a, r) => a + r.amountMinor, 0),
    totalNonCurrentAssetsMinor: nonCurrentAssets.reduce((a, r) => a + r.amountMinor, 0),
    liabilities, equity, retainedEarningsMinor, totalAssetsMinor, totalLiabilitiesEquityMinor,
    balanced: totalAssetsMinor === totalLiabilitiesEquityMinor,
  }
}

/* ─── ④ دفتر الأستاذ العام ─── */

export interface GeneralLedgerRow {
  date: string
  entryNumber: number
  description: string
  debitMinor: Minor
  creditMinor: Minor
  balanceMinor: Minor // رصيد جارٍ بطبيعة الحساب
}

export interface GeneralLedger {
  accountCode: string
  accountName: string
  openingMinor: Minor
  rows: GeneralLedgerRow[]
  closingMinor: Minor
}

export function generalLedger(
  journal: readonly JournalEntry[],
  accountCode: string,
  p: FinPeriod,
  extraNames?: Record<string, string>,
): GeneralLedger {
  const root = rootOf(accountCode)
  let opening = 0
  const rows: GeneralLedgerRow[] = []
  const sorted = journal.filter(entry => entry.date <= p.to).sort((a, b) => (a.date === b.date ? a.id - b.id : a.date.localeCompare(b.date)))
  for (const e of sorted) {
    for (const l of e.lines) {
      if (l.accountCode !== accountCode) continue
      if (beforeP(e.date, p)) {
        opening += accountBalance(root, l.debit, l.credit)
      } else if (inP(e.date, p)) {
        rows.push({ date: e.date, entryNumber: e.entryNumber, description: e.description, debitMinor: l.debit, creditMinor: l.credit, balanceMinor: 0 })
      }
    }
  }
  let running = opening
  for (const r of rows) {
    running += accountBalance(root, r.debitMinor, r.creditMinor)
    r.balanceMinor = running
  }
  return { accountCode, accountName: nameOf(accountCode, extraNames), openingMinor: opening, rows, closingMinor: running }
}

/* ─── ⑤ التدفق النقدي (نقدية وسيولة) ─── */

export type CashFlowActivity = 'operating' | 'investing' | 'financing'

export interface CashFlowRow { label: string; amountMinor: Minor; activity: CashFlowActivity } // موجب = داخل

export interface CashFlowReport {
  openingCashMinor: Minor
  /** أرصدة افتتاحية effective داخل الفترة بعد بدايتها؛ ليست تدفقات تشغيلية لكنها جزء من رصيد الإقفال. */
  openingBalanceAdjustmentsMinor: Minor
  inflows: CashFlowRow[]
  outflows: CashFlowRow[]
  totalInMinor: Minor
  totalOutMinor: Minor
  /** صافي كل نشاط (IAS 7): تشغيلي / استثماري / تمويلي — مجموعها = صافي التغير */
  operatingNetMinor: Minor
  investingNetMinor: Minor
  financingNetMinor: Minor
  netChangeMinor: Minor
  closingCashMinor: Minor
}

/**
 * تصنيف الحساب المقابل لنشاط التدفق (IAS 7 — الطريقة المباشرة):
 * استثماري: الأصول الثابتة ومجمع الإهلاك (1201/1202 وبادئة 12)
 * تمويلي: رأس المال وجاري الشريك والأرباح المرحلة (3xxx)
 * تشغيلي: كل الباقي (مبيعات/مشتريات/موردون/عملاء/رواتب/ضرائب/مصروفات…)
 */
const activityOf = (code: string): CashFlowActivity => {
  const acc = STANDARD_COA.find((a) => a.code === code)
  if (acc ? acc.parentCode === '12' : code.startsWith('12')) return 'investing'
  if (code.startsWith('3')) return 'financing'
  return 'operating'
}

/**
 * تدفق نقدي مباشر: كل حركة على حسابات النقدية (الخزائن/البنوك) داخل الفترة،
 * مجمعة بالحساب المقابل الأبرز في القيد ومصنفة تشغيلي/استثماري/تمويلي (IAS 7).
 * التحويلات بين الخزائن تتصافر داخل القيد فلا تظهر تدفقاً وهمياً.
 */
export function cashFlowReport(
  journal: readonly JournalEntry[],
  cashCodes: readonly string[],
  p: FinPeriod,
  extraNames?: Record<string, string>,
): CashFlowReport {
  const cashSet = new Set(cashCodes)
  let opening = 0
  let openingBalanceAdjustments = 0
  const inMap = new Map<string, CashFlowRow>()
  const outMap = new Map<string, CashFlowRow>()
  let operatingNetMinor = 0, investingNetMinor = 0, financingNetMinor = 0
  const visibleJournal = journal.filter(entry => entry.date <= p.to)
  const sourceOf = economicSourceResolver(visibleJournal)
  // A transfer can be removed from gross movement only if both cash legs are
  // inside this period and included in the selected cash accounts. Across a
  // boundary retain each leg: otherwise opening/closing cash becomes fictional.
  const pairedTransfers = new Set<number>()
  for (const group of pairedInterBranchTransferGroups(visibleJournal.filter(entry => inP(entry.date, p)))) {
    const safe = group.every(entry => {
      if (sourceOf(entry) === 'opening') return false
      const dueLines = entry.lines.filter(line => (line.accountCode === INTERBRANCH_RECEIVABLE || line.accountCode === INTERBRANCH_PAYABLE) && line.relatedBranchId != null)
      const cashLines = entry.lines.filter(line => cashSet.has(line.accountCode))
      const otherLines = entry.lines.filter(line => !dueLines.includes(line) && !cashLines.includes(line))
      // The generated transfer uses one cash account and optional 5108 fee.
      // Compound or partly selected cash entries are too ambiguous to eliminate.
      if (cashLines.length !== 1 || dueLines.includes(cashLines[0]) || otherLines.some(line => line.accountCode !== '5108')) return false
      const cash = cashLines[0].debit - cashLines[0].credit
      const due = dueLines.reduce((sum, line) => sum + line.debit - line.credit, 0)
      const fees = otherLines.reduce((sum, line) => sum + line.debit - line.credit, 0)
      return Number.isSafeInteger(cash) && Number.isSafeInteger(due) && Number.isSafeInteger(fees) && due !== 0 && cash + due + fees === 0 && dueLines.every(line => due > 0 ? line.credit === 0 : line.debit === 0) && ((due > 0 && cash <= -due) || (due < 0 && cash >= -due))
    })
    if (safe) group.forEach(entry => pairedTransfers.add(entry.id))
  }
  for (const e of visibleJournal) {
    const rawCashDelta = e.lines.reduce((a, l) => a + (cashSet.has(l.accountCode) ? l.debit - l.credit : 0), 0)
    // In the company-wide view, matched due-to/due-from lines identify the
    // internal principal. Remove that amount from gross cash movement while
    // preserving real bank fees posted on the source entry. Branch-scoped
    // reports contain only one side and intentionally retain the transfer.
    const internalPrincipalDelta = inP(e.date, p) && pairedTransfers.has(e.id)
      ? e.lines.filter((line) => (line.accountCode === INTERBRANCH_RECEIVABLE || line.accountCode === INTERBRANCH_PAYABLE) && line.relatedBranchId != null)
        .reduce((sum, line) => sum + line.debit - line.credit, 0)
      : 0
    const cashDelta = rawCashDelta + internalPrincipalDelta
    if (cashDelta === 0) continue
    // قيد التأسيس ليس تدفقاً تشغيلياً. إن سبق بداية الفترة يدخل رصيد أولها؛
    // وإن وقع داخلها يظهر كتسوية رصيد افتتاحي مستقلة حتى لا يُضخّم نقدية أول الفترة.
    if (sourceOf(e) === 'opening') {
      if (e.date < p.from) opening += cashDelta
      else if (e.date <= p.to) openingBalanceAdjustments += cashDelta
      continue
    }
    if (beforeP(e.date, p)) { opening += cashDelta; continue }
    if (!inP(e.date, p)) continue
    // Choose a counter-entry on the opposite side of the cash movement first.
    // Prefer economic accounts over tax/clearing lines; never let a large COGS
    // debit label an incoming sale receipt.
    const expectedSide = cashDelta > 0 ? 'credit' : 'debit'
    const preferredRoots = cashDelta > 0 ? ['revenue', 'liabilities', 'equity'] : ['expenses', 'assets', 'liabilities', 'equity']
    const counter = [...e.lines]
      .filter((l) => !cashSet.has(l.accountCode) && l[expectedSide] > 0)
      .sort((a, b) => {
        const rank = (code: string) => {
          const root = rootOf(code)
          const i = preferredRoots.indexOf(root)
          return i < 0 ? preferredRoots.length : i
        }
        return rank(a.accountCode) - rank(b.accountCode) || (b[expectedSide] - a[expectedSide])
      })[0] ?? [...e.lines].filter((l) => !cashSet.has(l.accountCode)).sort((a, b) => (b.debit + b.credit) - (a.debit + a.credit))[0]
    const label = counter ? nameOf(counter.accountCode, extraNames) : 'تحويلات نقدية'
    const activity = counter ? activityOf(counter.accountCode) : 'operating'
    if (activity === 'operating') operatingNetMinor += cashDelta
    else if (activity === 'investing') investingNetMinor += cashDelta
    else financingNetMinor += cashDelta
    const map = cashDelta > 0 ? inMap : outMap
    // Distinct account codes can share a display name (and even an activity).
    // Never merge their movements under an arbitrary first activity.
    const key = JSON.stringify([counter?.accountCode ?? null, activity, label])
    const cur = map.get(key) ?? { label, amountMinor: 0, activity }
    cur.amountMinor += Math.abs(cashDelta)
    map.set(key, cur)
  }
  const inflows = [...inMap.values()].sort((a, b) => b.amountMinor - a.amountMinor)
  const outflows = [...outMap.values()].sort((a, b) => b.amountMinor - a.amountMinor)
  const totalInMinor = inflows.reduce((a, r) => a + r.amountMinor, 0)
  const totalOutMinor = outflows.reduce((a, r) => a + r.amountMinor, 0)
  const netChangeMinor = totalInMinor - totalOutMinor
  return {
    openingCashMinor: opening,
    openingBalanceAdjustmentsMinor: openingBalanceAdjustments,
    inflows,
    outflows,
    totalInMinor,
    totalOutMinor,
    operatingNetMinor,
    investingNetMinor,
    financingNetMinor,
    netChangeMinor,
    closingCashMinor: opening + openingBalanceAdjustments + netChangeMinor,
  }
}

/* ─── ⑥ تقرير الضريبة ─── */

/** صف واحد في تفصيل تقرير الضريبة: مصدر اقتصادي واحد وأثره في البنود. */
export interface VatReportRow {
  /** المصدر الاقتصادي بعد حل القيود العاكسة؛ null للقيود البلا مصدر */
  sourceType: string | null
  label: string
  box: VatBox
  entries: number
  debitMinor: Minor
  creditMinor: Minor
  outputMinor: Minor
  inputMinor: Minor
  settledMinor: Minor
}

export interface VatReport {
  outputVatMinor: Minor // ضريبة مخرجات: صافي جانب المبيعات (مبيعات − مرتجعاتها)
  inputVatMinor: Minor // ضريبة مدخلات: صافي جانب المشتريات (مشتريات − مرتجعاتها)
  netDueMinor: Minor // إقرار الفترة: مخرجات − مدخلات (موجب = مستحق للدولة)
  settledMinor: Minor // المسدد للمصلحة خلال الفترة (سندات على 2102) — لا يدخل الإقرار
  remainingMinor: Minor // المتبقي بعد السداد = netDue − settled
  /**
   * تسوية حساب الضريبة (البند 7 — الأرصدة الافتتاحية): الرصيد الوارد من نظام سابق التزام حقيقي
   * (اكتمال المركز المالي الافتتاحي — IAS 1 / IFRS for SMEs §34) لا يدخل إقرار أي فترة، لكن
   * «المتبقي» الذي يراه المالك كان يخفيه: 2102 دائن بالدفتر والتقرير يقول صفر. الحدود نفسها
   * لميزان المراجعة (قبل `from` = أول الفترة)، والقيود المرئية فقط (`date <= to`).
   */
  openingBalanceMinor: Minor // رصيد حساب الضريبة أول الفترة (دائن − مدين) — وارد لا حركة فترة
  openingAdjustmentsMinor: Minor // قيود أصلها الاقتصادي `opening` داخل الفترة: تعديل على الوضع الوارد (صافي دائن − مدين)
  closingBalanceMinor: Minor // رصيد الحساب آخر الفترة = opening + openingAdjustments + netDue − settled = رصيد 2102 الدفتري (دائن − مدين)
  /** تفصيل المصادر المكوِّنة للبنود؛ مجموعها يساوي البنود بالقرش */
  rows: VatReportRow[]
}

const VAT_BOX_ORDER: Record<VatBox, number> = { output: 0, mixed: 1, input: 2, settlement: 3, directional: 4 }

/**
 * تقرير ض.ق.م بتصنيف **صريح وحاصر** لمصدر القيد (`vatClassification.ts` — البند 5):
 * - جانب المشتريات ومرتجعاتها = مدخلات، السندات على 2102 = تسوية سداد منفصلة، وكل مصادر الإيراد
 *   ومرتجعاتها = مخرجات، وفاتورة البيع «مختلطة»: دائنها مخرجات ومدينها (ضريبة المصروفات الداخلية)
 *   مدخلات — والقيد العاكس يُقلب بعدد حلقات العكس.
 * - مصروف العهدة بسند صرف يحمل `custodyInputVatMinor` مدخلاتٌ لا تسوية.
 * - قيود بلا sourceType (بيانات خارجية) والقيود اليدوية: تصنيف اتجاهي (دائن مخرجات/مدين مدخلات) بصف مستقل.
 * - كان «ما عدا ذلك» يسقط في المخرجات بصافيها، فظهرت ضريبة مدخلات فاتورة شراء السيارات والمصروفات
 *   الداخلية لفاتورة البيع «مخرجات سالبة»؛ الصافي كان صحيحاً وبندا الإقرار مشوهان.
 * - الافتتاحي لا يدخل البنود كما كان (رصيد لا حركة)، لكن يُعرض **تسوية الحساب** صراحةً (البند 7):
 *   رصيد أول الفترة + التعديلات الافتتاحية داخلها + صافي الإقرار − السداد = رصيد 2102 الدفتري آخر الفترة.
 */
export function vatReport(journal: readonly JournalEntry[], p: FinPeriod, vatCode = '2102'): VatReport {
  let output = 0, input = 0, settled = 0
  const visibleJournal = journal.filter(entry => entry.date <= p.to)
  const sourceOf = economicSourceResolver(visibleJournal)
  const byId = new Map(visibleJournal.map(entry => [entry.id, entry]))
  const rootOf = economicRootEntryResolver(visibleJournal)
  // عدد حلقات العكس حتى الأصل الاقتصادي (لتقليب أثر القيد العاكس للمصدر المختلط).
  const reversalHops = (entry: JournalEntry): number => reversalHopsOf(entry, byId)
  const custodyVatOrigin = (entry: JournalEntry): boolean => isCustodyInputVatOrigin(rootOf(entry))
  // تسوية الحساب: الرصيد الوارد قبل الفترة (كل القيود المرئية — افتتاحية وسواها — بنفس حدود ميزان
  // المراجعة)، والقيود الافتتاحية داخل الفترة تعديلٌ على الوضع الوارد لا حركة ضريبية للفترة.
  let openingBalance = 0, openingAdjustments = 0
  for (const e of visibleJournal) {
    let credit = 0, debit = 0
    for (const l of e.lines) {
      if (l.accountCode !== vatCode) continue
      credit += l.credit; debit += l.debit
    }
    if (credit === 0 && debit === 0) continue
    if (e.date < p.from) openingBalance += credit - debit
    else if (sourceOf(e) === 'opening') openingAdjustments += credit - debit
  }
  const rows = new Map<string, VatReportRow>()
  for (const e of visibleJournal) {
    if (!inP(e.date, p)) continue
    const economicSource = sourceOf(e)
    if (economicSource === 'opening') continue
    let credit = 0, debit = 0
    for (const l of e.lines) {
      if (l.accountCode !== vatCode) continue
      credit += l.credit; debit += l.debit
    }
    if (credit === 0 && debit === 0) continue
    const custody = custodyVatOrigin(e)
    const box: VatBox = custody ? 'input' : vatBoxOf(economicSource)
    const sides = classifyVatSides(box, { debit, credit }, reversalHops(e))
    output += sides.output; input += sides.input; settled += sides.settled
    const key = `${economicSource ?? ''}|${box}`
    const existing = rows.get(key)
    const label = custody ? 'سند صرف — مصروف عهدة بضريبة مدخلات' : vatSourceLabel(economicSource)
    if (existing) {
      existing.entries++; existing.debitMinor += debit; existing.creditMinor += credit
      existing.outputMinor += sides.output; existing.inputMinor += sides.input; existing.settledMinor += sides.settled
    } else {
      rows.set(key, { sourceType: economicSource ?? null, label, box, entries: 1, debitMinor: debit, creditMinor: credit, outputMinor: sides.output, inputMinor: sides.input, settledMinor: sides.settled })
    }
  }
  const netDueMinor = output - input
  const sortedRows = [...rows.values()].sort((a, b) => VAT_BOX_ORDER[a.box] - VAT_BOX_ORDER[b.box] || a.label.localeCompare(b.label, 'ar') || String(a.sourceType ?? '').localeCompare(String(b.sourceType ?? '')))
  return {
    outputVatMinor: output, inputVatMinor: input, netDueMinor, settledMinor: settled, remainingMinor: netDueMinor - settled,
    openingBalanceMinor: openingBalance, openingAdjustmentsMinor: openingAdjustments, closingBalanceMinor: openingBalance + openingAdjustments + netDueMinor - settled,
    rows: sortedRows,
  }
}

/* ─── تصدير CSV احترافي (أمر المالك: تصدير Excel بكل التقارير) ─── */

/** CSV بترميز UTF-8 BOM ليفتح في Excel بالعربية سليماً */
export function toCsv(headers: readonly string[], rows: readonly (readonly (string | number)[])[]): string {
  const escape = (v: string | number) => {
    let s = String(v)
    // Protect user-controlled text from spreadsheet formula execution while
    // preserving negative numeric accounting values as numbers.
    // Spreadsheet apps may ignore leading control/space characters before formulas.
    // Prefix text cells whose first non-space/control character is formula-like;
    // numeric negatives are still emitted as numbers.
    if (typeof v === 'string' && /^[\s\uFEFF]*[=+\-@]/.test(s)) s = `'${s}`
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return '\uFEFF' + [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n')
}
