/**
 * تسوية مصروف فاتورة الشراء — عكس استحقاق / استرداد مدفوع / تخفيض دين المورد.
 * ─────────────────────────────────────────────────────────────────────────────
 * التصحيح هنا **قيد عكسي مستقل بمستند**، لا تعديل للفاتورة ولا للاستحقاق ولا
 * للمخزون التاريخي. كل مصروف يُعالج وحده؛ باقي المصاريف تبقى كما هي.
 *
 * مصدر الأدلة هو قيد المستند الأصلي (فاتورة الشراء أو قيد المصروف اللاحق):
 * تُستخرج منه قيم المصروف والضريبة والدفع كما رُحّلت فعلاً، فلا يُعاد احتسابها
 * من إعدادات قد تتغير. ما لا يثبت من القيد يُرفض لا يُخمَّن.
 *
 * الأنماط:
 *  - cancel_payable   : عكس المتبقي غير المسدد من استحقاق جهة (مدين حساب الاستحقاق).
 *  - refund_treasury  : استرداد المصروف المدفوع إلى خزينة/بنك يحدده المستخدم مع دليل الاسترداد.
 *  - supplier_credit  : تخفيض دين المورد بالمصروف الذي حُمّل على حسابه (مدين 2101 بطرف المورد).
 *
 * المصروف المحمّل على المخزون يُقسَّم: نصيب ما بقي بالمخزون دائن 1103 ويخفض تكلفة
 * الصنف، ونصيب ما بيع دائن 5101، وفاتورة المشروع دائن 5110 مع بند تكلفة عاكس.
 * ضريبة المدخلات المثبتة أصلًا تُعكس دائنة على 2102 وتشترط مرجع الإشعار الضريبي.
 *
 * النواة خالصة: لا تعرف Zustand ولا التخزين. الحارس في أسفل الملف يتحقق من
 * الرسم الكامل للأدلة عند الكتابة والدمج والمزامنة والاستعادة.
 */
import type { Minor } from './money.ts'
import type { JournalEntry, JournalLine } from './ledger.ts'
import { assertBalanced } from './ledger.ts'
import { allocateExpense, type CostLine } from './costing.ts'
import { purchaseExpenseTaxParts } from './purchases.ts'

export type PurchaseExpenseReversalMode = 'cancel_payable' | 'refund_treasury' | 'supplier_credit'

export const PURCHASE_EXPENSE_REVERSAL_MODE_LABELS: Record<PurchaseExpenseReversalMode, string> = {
  cancel_payable: 'عكس استحقاق غير مسدد',
  refund_treasury: 'استرداد مصروف مدفوع',
  supplier_credit: 'تخفيض دين المورد',
}

/** الحد الأدنى من شكل مصروف الشراء كما تحتاجه النواة (يحققه PurchaseExpense في المستودع). */
export interface ReversalExpenseLike {
  nameAr: string
  amountMinor: number
  taxTreatment?: 'exempt' | 'exclusive' | 'inclusive'
  taxPercent?: number
  method: 'value' | 'qty'
  paidBy?: 'supplier' | 'treasury' | 'custody' | 'payable'
  payAccount?: string | null
  costTreatment?: 'inventory' | 'period'
  accountCode?: string
  payableAccountCode?: string
  beneficiaryName?: string
  costCenterId?: number | null
  vehicleId?: number | null
  category?: string
  late?: boolean
  date?: string
}

export interface ReversalPurchaseLineLike {
  itemId: number
  qty: number
  unitPriceMinor: number
  /** إجمالي نصيب السطر من كل المصاريف المحمّلة كما خُزّن؛ يُطابق عند إعادة الحساب. */
  expenseShareMinor: number
  vatPercent?: number | null
  inputVatMinor?: number | null
}

export interface ReversalPurchaseLike {
  id: number
  invoiceNumber: string
  supplierId: number
  date: string
  lines: ReversalPurchaseLineLike[]
  expenses: ReversalExpenseLike[]
  projectId?: number | null
  fx?: unknown
  journalEntryId: number | null
}

export interface ReversalPayableLike {
  id: number
  purchaseId: number
  expenseIndex: number
  amountMinor: number
  paidMinor: number
  payableAccountCode: string
  status: 'open' | 'partial' | 'paid'
  settlementEntryIds: number[]
  /** المحتسب ملغىً بالتسويات الجديدة؛ المحتسب الملغى بالمسار القديم يُستنتج من قيده. */
  cancelledMinor?: number
  refundedMinor?: number
  vehicleId?: number | null
  vehicleCostEntryId?: number | null
}

export interface ReversalItemLike {
  id: number
  stockQty: number
  costMinor: number
  stockValueMinor?: number
}

/** ملخص ما عُكس سابقاً لنفس المصروف؛ يُعاد بناؤه من مستندات التسوية السابقة. */
export interface PriorReversalLike {
  id: number
  journalEntryId: number
  mode: PurchaseExpenseReversalMode
  amountMinor: number
  baseMinor: number
  taxMinor: number
}

export interface PurchaseExpenseReversalRequest {
  purchase: ReversalPurchaseLike
  expenseIndex: number
  originEntry: JournalEntry
  payable: ReversalPayableLike | null
  items: readonly ReversalItemLike[]
  priorReversals: readonly PriorReversalLike[]
  mode: PurchaseExpenseReversalMode
  /** المبلغ المطلوب عكسه من الدفع (شامل حصة الضريبة)؛ غيابه = كل المتاح. */
  amountMinor?: number
  /** خزينة/بنك الاسترداد عند refund_treasury. */
  treasury?: string
}

export interface PurchaseExpenseReversalPlan {
  lines: JournalLine[]
  /** إجمالي ما عُكس من الدفع/الاستحقاق شامل الضريبة. */
  amountMinor: Minor
  /** صافي المصروف المعكوس (التكلفة) قبل الضريبة القابلة للخصم. */
  baseMinor: Minor
  /** حصة ض.ق.م المدخلات المعكوسة. */
  taxMinor: Minor
  /** نصيب التكلفة الذي خُفض من المخزون المتبقي (دائن 1103). */
  inventoryMinor: Minor
  /** نصيب التكلفة الذي أصاب بضاعة بيعت (دائن 5101). */
  cogsMinor: Minor
  /** نصيب فاتورة المشروع (دائن 5110). */
  projectMinor: Minor
  /** ما بقي متاحاً للعكس بعد هذه التسوية بنفس النمط (شامل الضريبة). */
  remainingMinor: Minor
  expenseAccount: string
  payableAccount: string
  /** تخفيض قيمة المخزون لكل صنف (يخفض متوسط تكلفته دون تغيير كميته). */
  itemReductions: { itemId: number; valueMinor: Minor }[]
  /** نصيب المركبة المعكوس بدفتر مركز التكلفة كما سُجل أصلًا (المبلغ الخام للمصروف). */
  vehicle: { vehicleId: number; amountMinor: Minor; category?: string } | null
  projectId: number | null
  costCenterId: number | null
  label: string
}

/** صيغة صريحة كي يضيّق TypeScript النوع بعد كل استدعاء يرمي حتماً. */
const fail: (message: string) => never = (message) => { throw new Error(message) }

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

/** تسمية المصروف كما كُتبت في سطور القيد الأصلي (نفس صيغة الترحيل حرفياً). */
export function purchaseExpenseLedgerLabel(expense: ReversalExpenseLike): string {
  return `${expense.nameAr}${expense.beneficiaryName ? ` — ${expense.beneficiaryName}` : ''}`
}

/**
 * يقسم مبلغاً من الدفع الكلي إلى صافي وحصة ضريبة بما لا يتجاوز المثبت، ويجعل
 * التسوية الكاملة تطابق المتبقي بدقة حتى لا يضيع قرش التقريب أو يظهر.
 */
export function splitReversalPayout(amountMinor: number, payoutTotal: number, taxTotal: number, priorBase: number, priorTax: number): { baseMinor: number; taxMinor: number } {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) fail('مبلغ التسوية غير صالح')
  if (!Number.isSafeInteger(payoutTotal) || !Number.isSafeInteger(taxTotal) || taxTotal < 0 || payoutTotal <= 0) fail('قيم القيد الأصلي غير صالحة')
  const baseTotal = payoutTotal - taxTotal
  if (baseTotal < 0) fail('قيم القيد الأصلي غير صالحة')
  const remaining = payoutTotal - priorBase - priorTax
  if (amountMinor > remaining) fail(`المطلوب عكسه ${amountMinor} يتجاوز المتاح ${remaining}`)
  let taxMinor: number
  if (amountMinor === remaining) taxMinor = taxTotal - priorTax
  else taxMinor = Math.min(taxTotal - priorTax, Math.round((amountMinor * taxTotal) / payoutTotal))
  let baseMinor = amountMinor - taxMinor
  if (baseMinor > baseTotal - priorBase) {
    baseMinor = baseTotal - priorBase
    taxMinor = amountMinor - baseMinor
  }
  if (taxMinor < 0 || baseMinor < 0) fail('توزيع التسوية بين الصافي والضريبة غير ممكن')
  return { baseMinor, taxMinor }
}

/** يوزع مبلغاً مقيساً على أنصبة سطور بأكبر باقٍ؛ المجموع يطابق الهدف بالضبط. */
function scaleShares(shares: readonly number[], target: number): number[] {
  const total = sum(shares)
  if (target <= 0) return shares.map(() => 0)
  if (total <= 0 || target > total) fail('النصيب المطلوب أكبر من نصيب المصروف المثبت')
  if (target === total) return [...shares]
  const exact = shares.map((share) => (share * target) / total)
  const floors = exact.map((value) => Math.floor(value))
  let remainder = target - sum(floors)
  const order = exact.map((value, index) => ({ index, fraction: value - Math.floor(value) })).sort((a, b) => b.fraction - a.fraction || a.index - b.index)
  for (const { index } of order) {
    if (remainder <= 0) break
    floors[index] += 1
    remainder -= 1
  }
  return floors
}

const PERIOD_DEBIT_NOTE = (label: string) => `مصروف داخلي — ${label}`
const PERIOD_TAX_NOTE = (label: string) => `ضريبة مدخلات مصروف — ${label}`
const PERIOD_CREDIT_NOTES = (label: string) => [`مصروف مستحق — ${label}`, `سداد مصروف — ${label}`, `سداد مصروف من العهدة — ${label}`]

/**
 * يحدد سطور مصروف فترة في قيد الفاتورة: المصروفات المتشابهة التسمية تُميَّز
 * بترتيبها؛ كل سطر مدين يقرن بسطر الضريبة وسطر الدفع التي تليه قبل المصروف التالي.
 */
function periodExpenseLineGroup(entry: JournalEntry, label: string, ordinal: number) {
  const debitLines = entry.lines.filter((line) => line.debit > 0 && line.credit === 0 && line.note === PERIOD_DEBIT_NOTE(label))
  const debit = debitLines[ordinal]
  if (!debit) fail(`تعذر إثبات سطور المصروف «${label}» في القيد الأصلي — يلزم مراجعة`)
  const position = entry.lines.indexOf(debit)
  const nextPosition = ordinal + 1 < debitLines.length ? entry.lines.indexOf(debitLines[ordinal + 1]) : entry.lines.length
  let taxLine: JournalLine | null = null
  let creditLine: JournalLine | null = null
  // سطور المصروف تُرحّل متتالية: مدين المصروف، [ضريبته]، دائن الدفع؛ أي مدين آخر يبدأ مصروفاً تالياً.
  for (let cursor = position + 1; cursor < nextPosition; cursor += 1) {
    const line = entry.lines[cursor]
    if (line.debit > 0 && line.credit === 0) {
      if (line.accountCode === '2102' && line.note === PERIOD_TAX_NOTE(label) && !taxLine) { taxLine = line; continue }
      break
    }
    if (!creditLine && line.credit > 0 && line.debit === 0 && PERIOD_CREDIT_NOTES(label).includes(line.note ?? '')) creditLine = line
  }
  if (!creditLine) fail(`تعذر إثبات سطر دفع المصروف «${label}» في القيد الأصلي`)
  return { expenseAccount: debit.accountCode, baseMinor: debit.debit, taxMinor: taxLine?.debit ?? 0, creditAccount: creditLine.accountCode, payoutMinor: creditLine.credit, creditNote: creditLine.note ?? '', costCenterId: debit.costCenterId ?? null }
}

/** أدلة المصروف كما رُحّل: الحسابات والمبالغ وطريقة الدفع الفعلية من القيد لا من الإعدادات. */
export interface PurchaseExpenseEvidence {
  treatment: 'period' | 'inventory'
  /** صافي المصروف في التكلفة (يشمل الضريبة غير القابلة للخصم). */
  costMinor: number
  /** إجمالي ما دُفع أو استُحق للمصروف (شامل الضريبة). */
  payoutMinor: number
  /** ضريبة المدخلات المثبتة مدينة على 2102 لهذا المصروف. */
  taxMinor: number
  /** طريقة الدفع الفعلية من سطر الدائن: مورد / خزينة / استحقاق جهة. */
  payer: 'supplier' | 'treasury' | 'payable'
  expenseAccount: string
  payableAccount: string
  costCenterId: number | null
  /** أنصبة سطور الفاتورة من تكلفة المصروف (للمصروف المحمّل). */
  lineShares: number[] | null
  late: boolean
}

const CUSTODY_REJECTION = 'مصروف مدفوع من عهدة موظف يحتاج مسار استرداد مستقلاً في ملف العهدة — سجّل الاسترداد من شاشة العهد ثم راجع القيد'

export function resolvePurchaseExpenseEvidence(purchase: ReversalPurchaseLike, expenseIndex: number, entry: JournalEntry): PurchaseExpenseEvidence {
  const expense = purchase.expenses[expenseIndex]
  if (!expense) fail('المصروف غير موجود في الفاتورة')
  if (!Number.isSafeInteger(expense.amountMinor) || expense.amountMinor <= 0) fail('قيمة المصروف غير صالحة')
  if (expense.paidBy === 'custody') fail(CUSTODY_REJECTION)
  const label = purchaseExpenseLedgerLabel(expense)
  const treatment: PurchaseExpenseEvidence['treatment'] = (expense.costTreatment ?? 'inventory') === 'inventory' ? 'inventory' : 'period'
  const isLate = Boolean(expense.late)
  const costCenterId = expense.costCenterId ?? null

  if (treatment === 'period') {
    // ترتيب هذا المصروف بين مصاريف الفترة السابقة له (شاملة إياه) ذات التسمية نفسها.
    const ordinal = purchase.expenses.slice(0, expenseIndex + 1).filter((row, index) => (row.costTreatment ?? 'inventory') === 'period' && !row.late && purchaseExpenseLedgerLabel(row) === label && index <= expenseIndex).length - 1
    const group = periodExpenseLineGroup(entry, label, Math.max(0, ordinal))
    if (group.creditNote === `سداد مصروف من العهدة — ${label}`) fail(CUSTODY_REJECTION)
    const payer: PurchaseExpenseEvidence['payer'] = group.creditNote === `مصروف مستحق — ${label}`
      ? (group.creditAccount === '2101' ? 'supplier' : 'payable')
      : 'treasury'
    if (payer === 'payable' && expense.paidBy !== 'payable') fail('سطر استحقاق المصروف لا يطابق طريقة الدفع المسجلة — يلزم مراجعة القيد الأصلي')
    if (payer === 'supplier' && expense.paidBy === 'payable') fail('استحقاق جهة حُمّل على حساب الموردين 2101 — يلزم مراجعة القيد الأصلي')
    if (payer === 'treasury' && (expense.paidBy ?? 'supplier') !== 'treasury') fail('سطر خزينة المصروف لا يطابق طريقة الدفع المسجلة — يلزم مراجعة القيد الأصلي')
    if (group.creditAccount === '2101' && expense.paidBy === 'payable') fail('استحقاق جهة حُمّل على حساب الموردين 2101 — يلزم مراجعة القيد الأصلي')
    return { treatment, costMinor: group.baseMinor, payoutMinor: group.payoutMinor, taxMinor: group.taxMinor, payer, expenseAccount: group.expenseAccount, payableAccount: group.creditAccount, costCenterId: group.costCenterId, lineShares: null, late: false }
  }

  if (isLate) {
    // مصروف لاحق: قيد مستقل بوصفه ومعروفة سطوره؛ لا ضريبة في هذا المسار.
    if (entry.sourceType !== 'purchase' || entry.sourceId !== purchase.id || typeof entry.description !== 'string' || !entry.description.startsWith(`مصروف لاحق «${expense.nameAr}» على فاتورة الشراء ${purchase.invoiceNumber}`)) fail('قيد المصروف اللاحق غير مثبت أو لا يطابق الفاتورة')
    if (entry.lines.some((line) => line.accountCode === '2102')) fail('المصروف اللاحق يحمل ضريبة مدخلات لا يثبتها مسار التسوية — يلزم مراجعة')
    const debits = entry.lines.filter((line) => line.debit > 0 && line.credit === 0)
    const credits = entry.lines.filter((line) => line.credit > 0 && line.debit === 0)
    if (!debits.length || credits.length !== 1 || debits.some((line) => typeof line.note !== 'string' || !line.note.startsWith(`${expense.nameAr} — `))) fail('سطور قيد المصروف اللاحق غير متطابقة — يلزم مراجعة')
    const [credit] = credits
    const payer: PurchaseExpenseEvidence['payer'] = expense.paidBy === 'payable' ? 'payable' : expense.paidBy === 'treasury' ? 'treasury' : 'supplier'
    if (credit.accountCode === '1108') fail(CUSTODY_REJECTION)
    if (payer === 'supplier' && credit.accountCode !== '2101') fail('سطر دفع المصروف اللاحق على حساب المورد غير مثبت')
    if (payer === 'payable' && (credit.accountCode === '2101' || credit.note !== `${expense.nameAr} — مستحق لـ ${(expense.beneficiaryName ?? '').trim()}`)) fail('سطر استحقاق المصروف اللاحق غير مثبت')
    if (payer === 'treasury' && credit.accountCode !== (expense.payAccount ?? '')) fail('سطر خزينة المصروف اللاحق غير مثبت')
    const costMinor = sum(debits.map((line) => line.debit))
    if (costMinor !== credit.credit) fail('مبلغ المصروف اللاحق لا يطابق سطوره — يلزم مراجعة')
    if (debits.every((line) => line.accountCode.startsWith('5'))) {
      if (debits.length !== 1) fail('سطور قيد المصروف اللاحق غير متطابقة — يلزم مراجعة')
      return { treatment: 'period', costMinor, payoutMinor: credit.credit, taxMinor: 0, payer, expenseAccount: debits[0].accountCode, payableAccount: credit.accountCode, costCenterId: debits[0].costCenterId ?? null, lineShares: null, late: true }
    }
    // محمّل على المخزون أو المشروع: التوزيع وقتها بين 1103/5101 (أو 5110) مثبت بالسطور،
    // وأنصبة سطور الفاتورة تُعاد من كمياتها وأسعارها الثابتة؛ التقسيم الحالي يتبع المخزون الباقي.
    if (debits.some((line) => !['1103', '5101', '5110'].includes(line.accountCode))) fail('سطور قيد المصروف اللاحق غير متطابقة — يلزم مراجعة')
    if (debits.some((line) => line.accountCode === '5110') !== (purchase.projectId != null)) fail('توزيع المصروف اللاحق لا يطابق صفة الفاتورة (مشروع/مخزون) — يلزم مراجعة')
    const costLines: CostLine[] = purchase.lines.map((line) => ({ itemId: line.itemId, qty: line.qty, unitPriceMinor: line.unitPriceMinor }))
    const lineShares = allocateExpense(costLines, { nameAr: expense.nameAr, amountMinor: costMinor, method: expense.method })
    return { treatment: 'inventory', costMinor, payoutMinor: credit.credit, taxMinor: 0, payer, expenseAccount: expense.accountCode ?? '5108', payableAccount: credit.accountCode, costCenterId, lineShares, late: true }
  }

  // ── مصروف محمّل على المخزون: أنصبة السطور تُعاد من الفاتورة وتطابق المخزّن ──
  const costLines: CostLine[] = purchase.lines.map((line) => ({ itemId: line.itemId, qty: line.qty, unitPriceMinor: line.unitPriceMinor }))
  const inventoryExpenses = purchase.expenses.filter((row) => (row.costTreatment ?? 'inventory') === 'inventory')
  const policy = (canRecoverInputTax: boolean) => ({ status: 'registered' as const, configuredPercent: 0, effectivePercent: 0, canRecoverInputTax, disclosureAr: '' })
  const partsFor = (row: ReversalExpenseLike, recoverable: boolean) => purchaseExpenseTaxParts(row, policy(recoverable))
  const sharesFor = (recoverable: boolean): { totals: number[]; byExpense: Map<ReversalExpenseLike, number[]> } => {
    const totals = purchase.lines.map(() => 0)
    const byExpense = new Map<ReversalExpenseLike, number[]>()
    for (const row of inventoryExpenses) {
      const shares = allocateExpense(costLines, { nameAr: row.nameAr, amountMinor: partsFor(row, recoverable).costMinor, method: row.method })
      byExpense.set(row, shares)
      shares.forEach((share, index) => { totals[index] += share })
    }
    return { totals, byExpense }
  }
  const storedShares = purchase.lines.map((line) => line.expenseShareMinor)
  const inventoryTaxTotal = sum(inventoryExpenses.map((row) => partsFor(row, true).taxMinor))
  // ضريبة البضاعة من سطور الفاتورة؛ ما زاد عنها في 2102 هو ضريبة المصاريف القابلة للخصم.
  const goodsVat = sum(purchase.lines.map((line) => line.inputVatMinor != null ? line.inputVatMinor : line.vatPercent == null ? 0 : Math.round((line.qty * line.unitPriceMinor * Math.max(0, line.vatPercent)) / 100)))
  const origin2102 = sum(entry.lines.filter((line) => line.accountCode === '2102' && line.debit > 0).map((line) => line.debit))
  const recoverable = inventoryTaxTotal === 0 || origin2102 === goodsVat + inventoryTaxTotal
  if (!recoverable && origin2102 !== goodsVat) fail('تعذر إثبات أهلية خصم ضريبة المصروف المحمّل من القيد الأصلي — يلزم مراجعة الضريبة قبل العكس')
  const shares = sharesFor(recoverable)
  if (!shares.totals.every((value, index) => value === storedShares[index])) fail('أنصبة سطور الفاتورة من المصاريف لا تطابق ما خُزّن — يلزم مراجعة الفاتورة قبل العكس')
  const parts = partsFor(expense, recoverable)
  const lineShares = shares.byExpense.get(expense) ?? null
  if (!lineShares) fail('نصيب المصروف من سطور الفاتورة غير مثبت')
  const payer: PurchaseExpenseEvidence['payer'] = expense.paidBy === 'payable' ? 'payable' : expense.paidBy === 'treasury' ? 'treasury' : 'supplier'
  const creditLine = entry.lines.find((line) => line.credit > 0 && line.debit === 0 && typeof line.note === 'string' && line.note.startsWith(`${expense.nameAr} — `)
    && (line.note.includes(' — مستحق لـ ') || line.note.includes(' — مدفوع من ')))
  if (payer === 'supplier') {
    if (creditLine) fail('سطر دفع المصروف المحمّل لا يطابق طريقة الدفع المسجلة')
    return { treatment, costMinor: parts.costMinor, payoutMinor: parts.payableMinor, taxMinor: recoverable ? parts.taxMinor : 0, payer, expenseAccount: expense.accountCode ?? '5108', payableAccount: '2101', costCenterId, lineShares, late: false }
  }
  if (!creditLine || creditLine.credit !== parts.payableMinor) fail('سطر دفع المصروف المحمّل غير مثبت أو لا يطابق ما حُسب من الفاتورة — يلزم مراجعة')
  if (payer === 'payable' && (creditLine.accountCode === '2101' || !creditLine.note?.includes(` — مستحق لـ ${expense.beneficiaryName?.trim() || 'جهة أخرى'}`))) fail('سطر استحقاق المصروف المحمّل غير مثبت')
  if (payer === 'treasury' && !creditLine.note?.includes(' — مدفوع من ')) fail('سطر خزينة المصروف المحمّل غير مثبت')
  return { treatment, costMinor: parts.costMinor, payoutMinor: parts.payableMinor, taxMinor: recoverable ? parts.taxMinor : 0, payer, expenseAccount: expense.accountCode ?? '5108', payableAccount: creditLine.accountCode, costCenterId, lineShares, late: false }
}

export function planPurchaseExpenseReversal(request: PurchaseExpenseReversalRequest): PurchaseExpenseReversalPlan {
  const { purchase, expenseIndex, originEntry, payable, items, priorReversals, mode } = request
  const expense = purchase.expenses[expenseIndex]
  if (!expense) fail('المصروف غير موجود في الفاتورة')
  if (purchase.fx != null) fail('فاتورة شراء بعملة أجنبية تحتاج مراجعة أثر العملة قبل عكس مصروف منها')
  if (purchase.journalEntryId == null) fail('فاتورة الشراء غير مرحّلة')
  if (!expense.late && originEntry.id !== purchase.journalEntryId) fail('القيد الأصلي لا يطابق فاتورة الشراء')
  if (originEntry.reversedByEntryId != null) fail('القيد الأصلي معكوس — لا تُعكس مصروفاً منه')
  if (!Array.isArray(originEntry.lines)) fail('سطور القيد الأصلي غير متاحة')
  const evidence = resolvePurchaseExpenseEvidence(purchase, expenseIndex, originEntry)
  const label = purchaseExpenseLedgerLabel(expense)
  const sortedPrior = [...priorReversals].sort((a, b) => a.journalEntryId - b.journalEntryId)
  const priorAmount = sum(sortedPrior.map((row) => row.amountMinor))
  const priorTax = sum(sortedPrior.map((row) => row.taxMinor))
  const priorCost = sum(sortedPrior.map((row) => row.baseMinor))
  if (priorAmount > evidence.payoutMinor || priorTax > evidence.taxMinor || priorCost > evidence.costMinor) fail('التسويات السابقة لهذا المصروف تتجاوز المثبت في القيد الأصلي — يلزم مراجعة')
  if (evidence.payer === 'payable') {
    if (!payable || payable.purchaseId !== purchase.id || payable.expenseIndex !== expenseIndex) fail('سجل الاستحقاق لا يطابق المصروف — يلزم مراجعة')
    if (payable.payableAccountCode !== evidence.payableAccount) fail('حساب الاستحقاق في السجل لا يطابق القيد الأصلي')
    if (!Number.isSafeInteger(payable.amountMinor) || payable.amountMinor !== evidence.payoutMinor) fail('مبلغ سجل الاستحقاق لا يطابق القيد الأصلي — يلزم مراجعة')
    if (!Number.isSafeInteger(payable.paidMinor) || payable.paidMinor < 0 || payable.paidMinor > payable.amountMinor) fail('المسدد في سجل الاستحقاق غير صالح')
  } else if (payable) fail('سجل استحقاق مرتبط بمصروف لم يُرحّل كاستحقاق — يلزم مراجعة')

  // ── المتاح حسب النمط وطريقة الدفع الفعلية ──
  let available: number
  if (mode === 'cancel_payable') {
    if (evidence.payer !== 'payable') fail('عكس الاستحقاق متاح لمصروف مستحق لجهة مستقلة بسجل استحقاق')
    available = payable!.amountMinor - payable!.paidMinor - (payable!.cancelledMinor ?? 0)
  } else if (mode === 'refund_treasury') {
    if (evidence.payer === 'supplier') fail('المصروف حُمّل على حساب المورد — استخدم تخفيض دين المورد أو سند قبض من المورد')
    if (typeof request.treasury !== 'string' || !request.treasury.trim()) fail('حدد الخزينة أو البنك الذي استُرد إليه المصروف')
    available = evidence.payer === 'payable' ? payable!.paidMinor - (payable!.refundedMinor ?? 0) : evidence.payoutMinor - priorAmount
  } else {
    if (evidence.payer !== 'supplier') fail('تخفيض دين المورد متاح فقط لمصروف حُمّل على حساب المورد')
    available = evidence.payoutMinor - priorAmount
  }
  const noneLeft = mode === 'cancel_payable' ? 'لا يوجد متبقٍ غير مسدد من هذا الاستحقاق' : mode === 'refund_treasury' ? 'لا يوجد مبلغ مدفوع متاح للاسترداد' : 'لا يوجد رصيد متاح لتخفيض دين المورد'
  if (!Number.isSafeInteger(available) || available <= 0) fail(noneLeft)
  const amountMinor = request.amountMinor ?? available
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) fail('مبلغ التسوية غير صالح')
  if (amountMinor > available) fail(`المطلوب ${amountMinor} أكبر من المتاح ${available}`)

  // ── توزيع المبلغ على الصافي والضريبة بنفس أساس الدفع الكلي ──
  const { baseMinor, taxMinor } = splitReversalPayout(amountMinor, evidence.payoutMinor, evidence.taxMinor, priorCost, priorTax)
  const remainingMinor = available - amountMinor

  const lines: JournalLine[] = []
  const costCenterId = evidence.costCenterId
  if (mode === 'cancel_payable') lines.push({ accountCode: evidence.payableAccount, debit: amountMinor, credit: 0, note: `عكس استحقاق مصروف — ${label}` })
  else if (mode === 'refund_treasury') lines.push({ accountCode: request.treasury!.trim(), debit: amountMinor, credit: 0, note: `استرداد مصروف — ${label}` })
  else lines.push({ accountCode: '2101', debit: amountMinor, credit: 0, note: `تخفيض دين المورد بمصروف — ${label}`, partyKind: 'supplier', partyId: purchase.supplierId })

  let inventoryMinor = 0, cogsMinor = 0, projectMinor = 0
  const itemReductions: { itemId: number; valueMinor: Minor }[] = []
  if (evidence.treatment === 'period') {
    lines.push({ accountCode: evidence.expenseAccount, debit: 0, credit: baseMinor, note: `عكس مصروف — ${label}`, ...(costCenterId != null ? { costCenterId } : {}) })
  } else {
    const scaled = scaleShares(evidence.lineShares!, baseMinor)
    const isProject = purchase.projectId != null
    const reductions = new Map<number, number>()
    purchase.lines.forEach((line, index) => {
      const share = scaled[index]
      if (share <= 0) return
      if (isProject) { projectMinor += share; return }
      const item = items.find((row) => row.id === line.itemId)
      const stockQty = item?.stockQty ?? 0
      // من كمية هذا السطر: ما زال بالمخزون على الأكثر رصيده الحالي (نفس أساس المصروف اللاحق).
      const stillInStock = Math.max(0, Math.min(stockQty, line.qty))
      const inventoryPortion = line.qty > 0 ? Math.round((share * stillInStock) / line.qty) : 0
      inventoryMinor += inventoryPortion
      cogsMinor += share - inventoryPortion
      if (inventoryPortion > 0) reductions.set(line.itemId, (reductions.get(line.itemId) ?? 0) + inventoryPortion)
    })
    for (const [itemId, valueMinor] of reductions) {
      const item = items.find((row) => row.id === itemId)
      if (!item || item.stockQty <= 0) fail('نصيب المخزون من المصروف لا يمكن خفضه لصنف رصيده غير موجب — راجع المخزون')
      const currentValue = Number.isSafeInteger(item.stockValueMinor) && item.stockValueMinor! >= 0 ? item.stockValueMinor! : Math.round(item.stockQty * item.costMinor)
      if (currentValue < valueMinor) fail(`قيمة المخزون الحالية للصنف #${itemId} أقل من نصيب المصروف — راجع حركة الصنف قبل العكس`)
      itemReductions.push({ itemId, valueMinor })
    }
    if (projectMinor > 0) lines.push({ accountCode: '5110', debit: 0, credit: projectMinor, note: `عكس تكلفة مشروع — ${label}` })
    if (inventoryMinor > 0) lines.push({ accountCode: '1103', debit: 0, credit: inventoryMinor, note: `خفض تكلفة المخزون المتبقي — ${label}` })
    if (cogsMinor > 0) lines.push({ accountCode: '5101', debit: 0, credit: cogsMinor, note: `عكس نصيب بضاعة بيعت — ${label}` })
  }
  if (taxMinor > 0) lines.push({ accountCode: '2102', debit: 0, credit: taxMinor, note: `عكس ض.ق.م مدخلات مصروف — ${label}` })
  assertBalanced(lines)

  // نصيب المركبة كما سُجل أصلًا بالمبلغ الخام للمصروف؛ يُقاس عند الجزئي.
  const fullReversal = priorAmount === 0 && amountMinor === evidence.payoutMinor
  const vehicle = expense.vehicleId != null
    ? { vehicleId: expense.vehicleId, amountMinor: fullReversal ? expense.amountMinor : Math.round((amountMinor * expense.amountMinor) / evidence.payoutMinor), category: expense.category ?? expense.nameAr }
    : null
  return { lines, amountMinor, baseMinor, taxMinor, inventoryMinor, cogsMinor, projectMinor, remainingMinor, expenseAccount: evidence.expenseAccount, payableAccount: evidence.payableAccount, itemReductions, vehicle, projectId: evidence.treatment === 'inventory' ? (purchase.projectId ?? null) : null, costCenterId, label }
}

/* ─── الحارس: يتحقق من رسم الأدلة كاملاً عند الكتابة والدمج والمزامنة والاستعادة ─── */

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => sameValue(value, b[index]))
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>
  const keys = Object.keys(left).filter(key => left[key] !== undefined).sort()
  const other = Object.keys(right).filter(key => right[key] !== undefined).sort()
  return keys.length === other.length && keys.every((key, index) => key === other[index] && sameValue(left[key], right[key]))
}

const isMinor = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/**
 * لقطة الحد الأدنى من الحالة التي يتحقق منها الحارس. كل مستند تسوية يجب أن يجد
 * قيده وفاتورته ومصروفه ولقطاته وأثره في المخزون والمركبة والمشروع مطابقة تماماً،
 * وأن لا تتجاوز تسويات المصروف الواحد ما ثبت أصلًا في القيد.
 */
export function assertPurchaseExpenseReversalsSafe(snapshot: Record<string, unknown>): void {
  const journal = snapshot.journal
  if (!Array.isArray(journal)) return
  const entries = journal as JournalEntry[]
  const reversalEntries = entries.filter((entry) => entry?.sourceType === 'purchase_expense_reversal')
  // لا شيء للفحص حين لا قيود ولا مستندات؛ وجود مستندات بلا قيود يُرفض أدناه.
  if (!reversalEntries.length && !(Array.isArray(snapshot.purchaseExpenseReversals) && (snapshot.purchaseExpenseReversals as unknown[]).length)) return
  const reject: () => never = () => { throw new Error('إثبات تسوية مصروف الشراء غير متطابق مع المستند أو القيد أو أثره — يلزم المراجعة') }
  const rows = (key: string): Record<string, unknown>[] => {
    const value = snapshot[key]
    if (!Array.isArray(value)) return reject()
    return value as Record<string, unknown>[]
  }
  const reversals = rows('purchaseExpenseReversals')
  const purchases = rows('purchases')
  const payables = rows('purchaseExpensePayables')
  const items = rows('items')
  const projectCosts = rows('projectCosts')
  const vehicleCostEntries = rows('vehicleCostEntries')
  const treasuries = Array.isArray(snapshot.treasuries) ? (snapshot.treasuries as { code: string }[]) : []
  const entryById = new Map(entries.map((entry) => [entry.id, entry]))
  const seenDocs = new Set<number>()
  const byExpense = new Map<string, { purchase: Record<string, unknown>; expenseIndex: number; evidence: PurchaseExpenseEvidence; rows: { entry: JournalEntry; doc: Record<string, unknown> }[] }>()

  for (const entry of reversalEntries) {
    const id = entry.sourceId
    if (!Number.isSafeInteger(id) || (id as number) <= 0 || entry.reversedByEntryId != null || entry.reversesEntryId != null || entry.memoOnly) reject()
    const matches = reversals.filter((row) => row?.id === id)
    if (matches.length !== 1 || seenDocs.has(id as number)) reject()
    seenDocs.add(id as number)
    const doc = matches[0]
    if (doc.journalEntryId !== entry.id || (doc.branchId ?? null) !== (entry.branchId ?? null)) reject()
    if (!Number.isSafeInteger(doc.purchaseId) || !Number.isSafeInteger(doc.expenseIndex) || (doc.expenseIndex as number) < 0) reject()
    if (typeof doc.number !== 'string' || !doc.number.trim() || typeof doc.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.date) || doc.date !== entry.date) reject()
    if (typeof doc.evidenceReference !== 'string' || !doc.evidenceReference.trim() || typeof doc.reason !== 'string' || !doc.reason.trim()) reject()
    if (doc.mode !== 'cancel_payable' && doc.mode !== 'refund_treasury' && doc.mode !== 'supplier_credit') reject()
    if (!isMinor(doc.amountMinor) || doc.amountMinor === 0 || !isMinor(doc.baseMinor) || !isMinor(doc.taxMinor) || !isMinor(doc.inventoryMinor) || !isMinor(doc.cogsMinor) || !isMinor(doc.projectMinor) || !isMinor(doc.remainingMinor) || !isMinor(doc.vehicleAmountMinor)) reject()
    if (doc.amountMinor !== (doc.baseMinor as number) + (doc.taxMinor as number)) reject()
    if ((doc.taxMinor as number) > 0 && (typeof doc.taxNoticeReference !== 'string' || !(doc.taxNoticeReference as string).trim())) reject()
    if (doc.mode === 'refund_treasury') {
      if (typeof doc.treasury !== 'string' || !doc.treasury || !treasuries.some((treasury) => treasury.code === doc.treasury)) reject()
    } else if (doc.treasury != null) reject()

    const purchaseMatches = purchases.filter((row) => row?.id === doc.purchaseId)
    if (purchaseMatches.length !== 1) reject()
    const purchase = purchaseMatches[0]
    const expenses = purchase.expenses as ReversalExpenseLike[] | undefined
    if (!Array.isArray(expenses) || purchase.fx != null || !Number.isSafeInteger(purchase.journalEntryId)) reject()
    const expense = expenses[doc.expenseIndex as number]
    if (!expense || !sameValue(expense, doc.expenseSnapshot)) reject()
    const originId = doc.originEntryId
    if (!Number.isSafeInteger(originId)) reject()
    const origin = entryById.get(originId as number)
    if (!origin || origin.sourceType !== 'purchase' || origin.sourceId !== purchase.id || origin.reversedByEntryId != null || !Array.isArray(origin.lines) || (origin.branchId ?? null) !== (entry.branchId ?? null)) reject()
    if (expense.late) {
      if (typeof origin.description !== 'string' || !origin.description.startsWith(`مصروف لاحق «${expense.nameAr}» على فاتورة الشراء ${String(purchase.invoiceNumber)}`)) reject()
    } else if (purchase.journalEntryId !== originId) reject()

    const evidence = resolvePurchaseExpenseEvidence(purchase as unknown as ReversalPurchaseLike, doc.expenseIndex as number, origin)
    const payableMatches = payables.filter((row) => row?.purchaseId === purchase.id && row?.expenseIndex === doc.expenseIndex)
    if (doc.payableSnapshot != null) {
      const snapshotPayable = doc.payableSnapshot as Record<string, unknown>
      if (payableMatches.length !== 1 || evidence.payer !== 'payable') reject()
      const payable = payableMatches[0]
      if (doc.payableId !== payable.id || snapshotPayable.id !== payable.id || snapshotPayable.purchaseId !== purchase.id || snapshotPayable.expenseIndex !== doc.expenseIndex
        || snapshotPayable.amountMinor !== payable.amountMinor || snapshotPayable.payableAccountCode !== payable.payableAccountCode
        || !isMinor(snapshotPayable.paidMinor) || (snapshotPayable.paidMinor as number) > (payable.paidMinor as number)) reject()
    } else if (evidence.payer === 'payable' || payableMatches.length) reject()

    // السطور: تُعاد من المستند ويجب أن تطابق القيد حرفياً.
    const label = purchaseExpenseLedgerLabel(expense)
    const expected: JournalLine[] = []
    const costCenterId = expense.costCenterId ?? null
    if (doc.mode === 'cancel_payable') expected.push({ accountCode: evidence.payableAccount, debit: doc.amountMinor as number, credit: 0, note: `عكس استحقاق مصروف — ${label}` })
    else if (doc.mode === 'refund_treasury') expected.push({ accountCode: doc.treasury as string, debit: doc.amountMinor as number, credit: 0, note: `استرداد مصروف — ${label}` })
    else expected.push({ accountCode: '2101', debit: doc.amountMinor as number, credit: 0, note: `تخفيض دين المورد بمصروف — ${label}`, partyKind: 'supplier', partyId: purchase.supplierId as number })
    if (evidence.treatment === 'period') {
      if (doc.inventoryMinor !== 0 || doc.cogsMinor !== 0 || doc.projectMinor !== 0) reject()
      expected.push({ accountCode: evidence.expenseAccount, debit: 0, credit: doc.baseMinor as number, note: `عكس مصروف — ${label}`, ...(costCenterId != null ? { costCenterId } : {}) })
    } else {
      if ((doc.inventoryMinor as number) + (doc.cogsMinor as number) + (doc.projectMinor as number) !== doc.baseMinor) reject()
      if (purchase.projectId != null ? (doc.projectMinor !== doc.baseMinor || doc.inventoryMinor !== 0 || doc.cogsMinor !== 0) : doc.projectMinor !== 0) reject()
      if ((doc.projectMinor as number) > 0) expected.push({ accountCode: '5110', debit: 0, credit: doc.projectMinor as number, note: `عكس تكلفة مشروع — ${label}` })
      if ((doc.inventoryMinor as number) > 0) expected.push({ accountCode: '1103', debit: 0, credit: doc.inventoryMinor as number, note: `خفض تكلفة المخزون المتبقي — ${label}` })
      if ((doc.cogsMinor as number) > 0) expected.push({ accountCode: '5101', debit: 0, credit: doc.cogsMinor as number, note: `عكس نصيب بضاعة بيعت — ${label}` })
    }
    if ((doc.taxMinor as number) > 0) expected.push({ accountCode: '2102', debit: 0, credit: doc.taxMinor as number, note: `عكس ض.ق.م مدخلات مصروف — ${label}` })
    if (!sameValue(entry.lines, expected)) reject()

    // تخفيض المخزون: مجموع ما خُفض لكل صنف يطابق 1103 ولا يخرج تكلفته عن النطاق.
    const reductions = doc.itemReductions as { itemId: number; valueMinor: number }[] | undefined
    if (!Array.isArray(reductions)) reject()
    if (sum(reductions.map((row) => (row && isMinor(row.valueMinor) ? row.valueMinor : NaN))) !== doc.inventoryMinor) reject()
    for (const row of reductions) {
      if (!Number.isSafeInteger(row?.itemId) || !isMinor(row?.valueMinor) || row.valueMinor <= 0) reject()
      const item = items.find((candidate) => candidate?.id === row.itemId)
      if (!item || !isMinor(item.costMinor) || typeof item.stockQty !== 'number' || !Number.isFinite(item.stockQty)) reject()
    }

    // المركبة: بند عاكس سالب بنفس المركز والفئة مرتبط بهذا القيد.
    if (doc.vehicleCostEntryId != null) {
      const vehicleRows = vehicleCostEntries.filter((row) => row?.id === doc.vehicleCostEntryId)
      if (vehicleRows.length !== 1 || expense.vehicleId == null) reject()
      const vehicle = vehicleRows[0]
      if (vehicle.vehicleId !== expense.vehicleId || vehicle.kind !== 'internal_revenue' || vehicle.amountMinor !== -(doc.vehicleAmountMinor as number) || vehicle.journalEntryId !== entry.id || vehicle.purchaseId !== purchase.id || !['paid', 'accrued', 'partial'].includes(String(vehicle.status))) reject()
    } else if (expense.vehicleId != null || (doc.vehicleAmountMinor as number) !== 0) reject()

    // المشروع: بند تكلفة عاكس سالب بنفس قيمة 5110 مرتبط بهذا القيد.
    if (doc.projectCostId != null) {
      const costRows = projectCosts.filter((row) => row?.id === doc.projectCostId)
      if (costRows.length !== 1) reject()
      const cost = costRows[0]
      if (cost.projectId !== purchase.projectId || cost.amountMinor !== -(doc.projectMinor as number) || cost.journalEntryId !== entry.id || cost.source !== 'purchase' || cost.lines != null) reject()
    } else if ((doc.projectMinor as number) !== 0) reject()

    const key = `${purchase.id}:${doc.expenseIndex}`
    const group = byExpense.get(key) ?? { purchase, expenseIndex: doc.expenseIndex as number, evidence, rows: [] }
    group.rows.push({ entry, doc })
    byExpense.set(key, group)
  }

  // التراكمي لكل مصروف: لا تجاوز للمثبت، ولا إلغاء فوق المتبقي، ولا استرداد فوق المدفوع.
  for (const { purchase, expenseIndex, evidence, rows: groupRows } of byExpense.values()) {
    const ordered = [...groupRows].sort((a, b) => a.entry.id - b.entry.id)
    const payableRows = payables.filter((row) => row?.purchaseId === purchase.id && row?.expenseIndex === expenseIndex)
    const payable = payableRows.length === 1 ? payableRows[0] as unknown as ReversalPayableLike : null
    if (evidence.payer === 'payable' && (!payable || !isMinor(payable.paidMinor) || payable.amountMinor !== evidence.payoutMinor)) reject()
    const legacyCancelled = payable != null && entries.some((entry) => entry.sourceType === 'purchase_expense_cancel' && entry.sourceId === payable.id)
    let reversedAmount = 0, reversedTax = 0, reversedCost = 0
    let cancelled = legacyCancelled && payable ? payable.amountMinor : 0
    let refunded = 0
    for (const { doc } of ordered) {
      reversedAmount += doc.amountMinor as number
      reversedTax += doc.taxMinor as number
      reversedCost += doc.baseMinor as number
      if (doc.mode === 'cancel_payable') cancelled += doc.amountMinor as number
      if (doc.mode === 'refund_treasury' && evidence.payer === 'payable') refunded += doc.amountMinor as number
      if (reversedAmount > evidence.payoutMinor || reversedTax > evidence.taxMinor || reversedCost > evidence.costMinor) reject()
      // المتبقي بعد التسوية لا يتجاوز ما كان متاحاً حينها؛ للمورد والخزينة يطابق بالضبط.
      const ceiling = doc.mode === 'cancel_payable' ? evidence.payoutMinor - cancelled : doc.mode === 'refund_treasury' && payable ? (payable.paidMinor as number) - refunded : evidence.payoutMinor - reversedAmount
      if ((doc.remainingMinor as number) > ceiling) reject()
      if ((doc.mode === 'supplier_credit' || (doc.mode === 'refund_treasury' && evidence.payer === 'treasury')) && doc.remainingMinor !== ceiling) reject()
    }
    if (payable) {
      if ((payable.cancelledMinor ?? 0) !== cancelled - (legacyCancelled ? payable.amountMinor : 0)) reject()
      if ((payable.refundedMinor ?? 0) !== refunded) reject()
      if ((payable.paidMinor as number) + cancelled > payable.amountMinor) reject()
      if (refunded > (payable.paidMinor as number)) reject()
      if (!Array.isArray(payable.settlementEntryIds) || payable.settlementEntryIds.some((entryId) => !entryById.has(entryId))) reject()
    }
  }
  // لا مستند تسوية بلا قيد.
  if (reversals.some((doc) => !Number.isSafeInteger(doc?.id) || !seenDocs.has(doc.id as number))) reject()
}
