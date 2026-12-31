/**
 * كشف مصروفات المشروع التفصيلي (طلب المالك 2026-10-22): سطر مستقل لكل
 * **بند** في كل مستند مصروف — بتاريخه وفاتورته المرجعية ومورده وتصنيفه
 * وكميته وسعره وصافيه وضريبته وقيدِه — لا اختصاراً للفئات الرئيسية فقط،
 * حتى يجد أي مراجع كل جنيه/ريال صُرف وأين ذهب. نواة نقية: تدخلها بنود
 * projectCosts كما هي (بكل مصادرها: يدوي/شهادة باطن/يومية/شراء/صرف مواد)
 * ودوابّ أسماء، ويخرج دفتر مسطّح جاهز للعرض والطباعة والتصدير.
 */
import { COST_KIND_LABELS, type CostKind, type ProjectExpenseLineComputed } from './contracting.ts'
import { CUSTODY_ACCOUNT } from './custody.ts'
import type { JournalLine } from './ledger.ts'

type Minor = number

/* ─── تصنيف الطرف الدائن لقيد المستند (مصدر أعمدة السداد — التقرير يقرأ الدفتر لا لقطة المستند) ───
 * مستندات التكلفة تأتي من خمسة مصادر؛ المستند اليدوي يحمل لقطة سداده، أما فاتورة الشراء المربوطة
 * وإذن الصرف وشهادة الباطن فتحمل المبلغ والقيد فقط — فكان الكشف يعرض «بدون ضريبة / آجل بالكامل /
 * مصدر نقدي» حيث الدفتر 2102 مدين بالضريبة، وخزينة دائنة بالمدفوع، و1103 دائناً بصرف المخزون،
 * و2108/2112 دائنتين بما اقتُطع من مستحق المقاول. المصدر الواحد للحقائق المالية هو القيد نفسه. */
const PAYABLE_ACCOUNT = '2101' // الموردون (الدائنون) — الآجل على المورد/المقاول
const INVENTORY_ACCOUNT = '1103' // المخزون — صرف مواد من المخزون بلا نقدية
/** محتجزات مقاولي الباطن (2108) وضريبة الاستقطاع المستحقة (2112): تُقتطع من مستحق المقاول ولا تُدفع له */
const WITHHELD_ACCOUNTS: readonly string[] = ['2108', '2112']
const INPUT_VAT_ACCOUNT = '2102'
const PROJECT_COST_ACCOUNT = '5110'
/** التزام آخر (مصروف شراء مستحق لجهة نقل/تخزين 2117، أو حساب مخصص 2xxx) — الآجل لجهة غير المورد */
const isOtherLiability = (code: string) => code.startsWith('2') && code !== INPUT_VAT_ACCOUNT && !WITHHELD_ACCOUNTS.includes(code)

/** الشكل البنيوي الأدنى لقيد دفتر اليومية الذي يحتاجه الكشف */
export interface JournalEntryLike {
  lines: readonly Pick<JournalLine, 'accountCode' | 'debit' | 'credit'>[]
}

/** كيف سُدِّد قيد المستند في الدفتر — بالقرش، من سطور القيد نفسها (وعكس التكلفة بالسالب) */
export interface ExpenseSettlement {
  /** ض.ق.م المدخلات المدينة على 2102 */
  vatMinor: Minor
  /** دائن الخزائن/البنوك + عهد الموظفين (1108) — مدفوع عند الترحيل */
  paidMinor: Minor
  /** دائن 2101 — الآجل على المورد/المقاول (وكل التزام 2xxx آخر كمصروف مستحق لجهة نقل 2117) */
  dueMinor: Minor
  /** دائن 2108/2112 — محتجز/مستقطع من مستحق المقاول */
  withheldMinor: Minor
  /** دائن 1103 — صرف من المخزون */
  stockMinor: Minor
  /** أي دائن آخر لا يصنّفه الكشف (يجب أن يبقى صفراً؛ يكشفه الضابط) */
  otherMinor: Minor
  /** أكواد الخزائن/البنوك التي دُفع منها (بلا عهدة الموظفين) — لأسمائها في عمود مصدر السداد */
  payAccountCodes: string[]
  /** المدفوع من عهدة موظف (1108) */
  custodyPaidMinor: Minor
}

export function expenseSettlementOfEntry(entry: JournalEntryLike, payAccounts: readonly string[] = []): ExpenseSettlement {
  const pay = new Set([...payAccounts, CUSTODY_ACCOUNT])
  const codes = new Set<string>()
  const s: ExpenseSettlement = { vatMinor: 0, paidMinor: 0, dueMinor: 0, withheldMinor: 0, stockMinor: 0, otherMinor: 0, payAccountCodes: [], custodyPaidMinor: 0 }
  // عكس تكلفة (5110 دائن): الطرف الذي خُفّض دينه/استُردّ له هو المدين — يُعرض بالسالب لتبقى الهوية مدفوع + آجل + … = الإجمالي
  const reversal = entry.lines.reduce((a, l) => (l.accountCode === PROJECT_COST_ACCOUNT ? a + l.credit - l.debit : a), 0) > 0
  for (const line of entry.lines) {
    if (line.accountCode === INPUT_VAT_ACCOUNT) { s.vatMinor += line.debit - line.credit; continue } // مدين = ضريبة مدخلات، دائن (عكس) = بالسالب
    const amount = reversal ? line.debit - line.credit : line.credit - line.debit
    if (amount <= 0) continue
    const signed = reversal ? -amount : amount
    if (line.accountCode === PAYABLE_ACCOUNT || isOtherLiability(line.accountCode)) s.dueMinor += signed
    else if (line.accountCode === INVENTORY_ACCOUNT) s.stockMinor += signed
    else if (WITHHELD_ACCOUNTS.includes(line.accountCode)) s.withheldMinor += signed
    else if (line.accountCode === CUSTODY_ACCOUNT) { s.custodyPaidMinor += signed; s.paidMinor += signed }
    else if (pay.has(line.accountCode)) { s.paidMinor += signed; codes.add(line.accountCode) }
    else s.otherMinor += signed
  }
  s.payAccountCodes = [...codes]
  return s
}

/** الشكل البنيوي الأدنى لمستند تكلفة مشروع (ProjectCost في المستودع يحققه) */
export interface ProjectCostLike {
  id: number
  expenseNumber?: string
  invoiceRef?: string
  date: string
  kind: CostKind
  description: string
  amountMinor: Minor
  vatMinor?: number
  grossMinor?: number
  lines?: ProjectExpenseLineComputed[]
  treasury?: string | null
  custodyFileId?: number | null
  payment: 'cash' | 'credit' | 'mixed'
  paidMinor?: number
  dueMinor?: number
  supplierId?: number | null
  source?: 'manual' | 'sub_certificate' | 'daily_work' | 'purchase' | 'material_issue'
  journalEntryId: number
}

export const PROJECT_COST_SOURCE_LABELS: Record<string, string> = {
  manual: 'تسجيل يدوي',
  sub_certificate: 'شهادة مقاول باطن',
  daily_work: 'أجور يومية مسوّاة',
  purchase: 'فاتورة شراء مربوطة',
  material_issue: 'إذن صرف مواد',
}

export interface ProjectExpenseLedgerRow {
  costId: number
  /** تاريخ المستند YYYY-MM-DD */
  date: string
  /** رقم مستند المصروف PEX-0001 */
  expenseNumber: string
  /** رقم فاتورة المورد/المرجع الخارجي المسجل منه المصروف */
  invoiceRef: string
  supplierName: string
  /** مصدر البند (يدوي/شهادة باطن/…) */
  sourceLabel: string
  /** بيان المستند العام (ملاحظاته) */
  docDescription: string
  /** بيان بند الفاتورة نفسه */
  lineDescription: string
  /** التصنيف الحر كما سُجّل (لقطة)، أو اسم الفئة للبنود القديمة */
  categoryName: string
  /** فئة التكلفة المحاسبية (الحوض) */
  kindName: string
  boqLabel: string
  qty: number
  unitPriceMinor: Minor
  netMinor: Minor
  vatMinor: Minor
  grossMinor: Minor
  taxLabel: string
  /** مدفوع/آجل على مستوى المستند كله (يُعاد في سطور بنوده) — من الطرف الدائن لقيد المستند في الدفتر */
  docPaidMinor: Minor
  docDueMinor: Minor
  /** محتجز/مستقطع من مستحق المقاول (2108/2112 دائن) — شهادات الباطن */
  docWithheldMinor: Minor
  /** صرف من المخزون (1103 دائن) — أذون الصرف */
  docStockMinor: Minor
  paymentSourceLabel: string
  journalEntryNumber: number
}

export interface ProjectExpenseLedger {
  rows: ProjectExpenseLedgerRow[]
  totals: {
    netMinor: Minor; vatMinor: Minor; grossMinor: Minor; paidMinor: Minor; dueMinor: Minor
    /** محتجز/مستقطع من مستحق مقاولي الباطن */
    withheldMinor: Minor
    /** صرف من المخزون */
    stockMinor: Minor
    docsCount: number; linesCount: number
  }
}

export interface ProjectExpenseLedgerLookups {
  supplierName: (id: number | null | undefined) => string
  treasuryName: (code: string | null | undefined) => string
  custodyLabel: (fileId: number | null | undefined) => string
  boqLabel: (id: number | null | undefined) => string
  journalEntryNumber: (entryId: number) => number
  /**
   * قيد المستند من دفتر اليومية — مصدر أعمدة الضريبة والسداد (الطبقة ⑥: التقرير يقرأ الدفتر).
   * غيابه (أو غياب القيد) يُبقي لقطة المستند كما كانت للتوافق مع المستدعين القدامى.
   */
  journalEntry?: (entryId: number) => JournalEntryLike | undefined
  /** أكواد الخزائن/البنوك — مصادر الدفع النقدي (وعهدة الموظفين 1108 تُعدّ دفعاً دائماً) */
  payAccounts?: readonly string[]
  /**
   * اسم الجهة الدائنة للقيد حين لا يحمله المستند: فاتورة الشراء المربوطة تحمل المورد في فاتورتها،
   * وشهادة الباطن تحمل مقاولها (أو مورده المربوط) في عقدها — فلا يبقى عمود «المورد/الجهة» «—»
   * لطرف له ذمة في الدفتر. الواجهة تمرر `projectCostCreditorLabel` بمستندات المتجر.
   */
  creditorLabel?: (entryId: number) => string | undefined
}

/** مستندات المتجر التي تربط القيد بجهته الدائنة (أشكال بنيوية دنيا — لا تعتمد على المستودع) */
export interface ProjectCostCreditorParties {
  purchases: readonly { id: number; supplierId: number | null }[]
  subContracts: readonly { id: number; supplierId: number | null; contractorName: string }[]
  subCertificates: readonly { id: number; contractId: number }[]
  supplierName: (id: number | null | undefined) => string
}

/** الجهة الدائنة لقيد التكلفة من مصدره: مورد فاتورة الشراء، أو مقاول الباطن/مورده المربوط — وإلا undefined */
export function projectCostCreditorLabel(
  entry: { sourceType: string; sourceId: number | null } | undefined,
  parties: ProjectCostCreditorParties,
): string | undefined {
  if (!entry) return undefined
  if (entry.sourceType === 'purchase') {
    const purchase = parties.purchases.find((p) => p.id === entry.sourceId)
    if (!purchase) return undefined
    return purchase.supplierId ? parties.supplierName(purchase.supplierId) : 'شراء نقدي بلا مورد'
  }
  if (entry.sourceType === 'sub_certificate') {
    const certificate = parties.subCertificates.find((k) => k.id === entry.sourceId)
    const contract = certificate && parties.subContracts.find((sc) => sc.id === certificate.contractId)
    if (!contract) return undefined
    return contract.supplierId != null ? parties.supplierName(contract.supplierId) : contract.contractorName
  }
  return undefined
}

/** لقطة المستند (القاعدة النقدية/الآجلة القديمة) — متى غاب القيد أو كان القيد مشتركاً بين عدة مستندات */
function snapshotOf(cost: ProjectCostLike, gross: Minor, payAccountCodes: readonly string[] = []): ExpenseSettlement {
  const paid = cost.paidMinor ?? (cost.payment === 'cash' ? gross : 0)
  return {
    vatMinor: cost.vatMinor ?? 0, paidMinor: paid, dueMinor: Math.max(0, gross - paid),
    withheldMinor: 0, stockMinor: 0, otherMinor: 0,
    payAccountCodes: payAccountCodes.length ? [...payAccountCodes] : cost.treasury && paid > 0 ? [cost.treasury] : [],
    custodyPaidMinor: 0,
  }
}

/** سداد المستند: من قيده في الدفتر إن كان القيد له وحده (5110 = مبلغه)، وإلا لقطة المستند */
function settlementOf(cost: ProjectCostLike, gross: Minor, lookups: ProjectExpenseLedgerLookups): ExpenseSettlement {
  const entry = lookups.journalEntry?.(cost.journalEntryId)
  if (!entry) return snapshotOf(cost, gross)
  const settlement = expenseSettlementOfEntry(entry, lookups.payAccounts ?? [])
  const share = entry.lines.reduce((a, l) => (l.accountCode === PROJECT_COST_ACCOUNT ? a + l.debit - l.credit : a), 0)
  if (share === cost.amountMinor) return settlement
  // قيد مشترك (تسوية أجور عامل يغطي أكثر من مشروع + تشغيل عام 5108): نصيب المستند لقطته — مدفوع كامل نقدياً —
  // ومصدر الدفع للّاسم من القيد؛ فلا يُنسب للمستند نقديةُ مستند آخر ولا نصيب التشغيل العام
  return snapshotOf(cost, gross, settlement.payAccountCodes)
}

function paymentSourceLabel(cost: ProjectCostLike, s: ExpenseSettlement, lookups: ProjectExpenseLedgerLookups): string {
  const parts: string[] = []
  if (s.custodyPaidMinor > 0) parts.push(lookups.custodyLabel(cost.custodyFileId))
  const treasuryNames = s.payAccountCodes.map((code) => lookups.treasuryName(code)).filter(Boolean)
  if (treasuryNames.length) parts.push(treasuryNames.join(' + '))
  if (s.paidMinor > 0 && !parts.length) parts.push('مصدر نقدي')
  if (s.stockMinor > 0) parts.push(`من المخزون (${INVENTORY_ACCOUNT} — صرف مواد)`)
  if (s.withheldMinor > 0) parts.push(`محتجز/مستقطع (${WITHHELD_ACCOUNTS.join('/')})`)
  if (s.dueMinor > 0) parts.push(parts.length ? 'آجل' : 'آجل بالكامل')
  else if (s.dueMinor < 0) parts.push('عكس تكلفة — يخفض المستحق (بالسالب)')
  return parts.join(' · ')
}

function taxLabelOf(line: ProjectExpenseLineComputed): string {
  if (line.taxMode === 'exempt') return 'معفى'
  if (line.taxMode === 'inclusive') return `شاملة الضريبة (${line.vatPercent}٪)`
  if (line.taxMode === 'exclusive') return `+ضريبة ${line.vatPercent}٪`
  return 'بدون ضريبة'
}

export function buildProjectExpenseLedger(
  costs: readonly ProjectCostLike[],
  lookups: ProjectExpenseLedgerLookups,
): ProjectExpenseLedger {
  const sorted = [...costs].sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1))
  const rows: ProjectExpenseLedgerRow[] = []
  const totals = { netMinor: 0, vatMinor: 0, grossMinor: 0, paidMinor: 0, dueMinor: 0, withheldMinor: 0, stockMinor: 0, docsCount: 0, linesCount: 0 }

  for (const cost of sorted) {
    const settlement = settlementOf(cost, cost.grossMinor ?? cost.amountMinor + (cost.vatMinor ?? 0), lookups)
    // المستندات بلا بنود (شراء مربوط/صرف/شهادة باطن/أجور يومية) تحمل المبلغ فقط: ضريبتها من قيدها (2102)
    const docVat = cost.lines && cost.lines.length > 0 ? (cost.vatMinor ?? 0) : settlement.vatMinor
    const docGross = cost.lines && cost.lines.length > 0
      ? (cost.grossMinor ?? cost.amountMinor + (cost.vatMinor ?? 0))
      : cost.amountMinor + docVat
    const paid = settlement.paidMinor
    const due = settlement.dueMinor
    totals.docsCount += 1
    totals.netMinor += cost.amountMinor
    totals.vatMinor += docVat
    totals.grossMinor += docGross
    totals.paidMinor += paid
    totals.dueMinor += due
    totals.withheldMinor += settlement.withheldMinor
    totals.stockMinor += settlement.stockMinor

    const base = {
      costId: cost.id,
      date: cost.date.slice(0, 10),
      expenseNumber: cost.expenseNumber ?? `PEX-${String(cost.id).padStart(4, '0')}`,
      invoiceRef: cost.invoiceRef ?? '',
      supplierName: cost.supplierId != null ? lookups.supplierName(cost.supplierId) : (lookups.creditorLabel?.(cost.journalEntryId) ?? lookups.supplierName(cost.supplierId)),
      sourceLabel: PROJECT_COST_SOURCE_LABELS[cost.source ?? 'manual'] ?? 'تسجيل يدوي',
      docDescription: cost.description,
      docPaidMinor: paid,
      docDueMinor: due,
      docWithheldMinor: settlement.withheldMinor,
      docStockMinor: settlement.stockMinor,
      paymentSourceLabel: paymentSourceLabel(cost, settlement, lookups),
      journalEntryNumber: lookups.journalEntryNumber(cost.journalEntryId),
    }

    if (cost.lines && cost.lines.length > 0) {
      for (const line of cost.lines) {
        totals.linesCount += 1
        rows.push({
          ...base,
          lineDescription: line.description,
          categoryName: line.categoryNameAr ?? COST_KIND_LABELS[line.kind].nameAr,
          kindName: COST_KIND_LABELS[line.kind].nameAr,
          boqLabel: lookups.boqLabel(line.boqItemId),
          qty: line.qty,
          unitPriceMinor: line.unitPriceMinor,
          netMinor: line.netMinor,
          vatMinor: line.vatMinor,
          grossMinor: line.grossMinor,
          taxLabel: taxLabelOf(line),
        })
      }
    } else {
      totals.linesCount += 1
      rows.push({
        ...base,
        lineDescription: cost.description,
        categoryName: COST_KIND_LABELS[cost.kind].nameAr,
        kindName: COST_KIND_LABELS[cost.kind].nameAr,
        boqLabel: '',
        qty: 1,
        unitPriceMinor: cost.amountMinor,
        netMinor: cost.amountMinor,
        vatMinor: docVat,
        grossMinor: docGross,
        taxLabel: docVat !== 0 ? 'ضريبة مدخلات' : 'بدون ضريبة',
      })
    }
  }
  return { rows, totals }
}

/** أعمدة التصدير الموحدة (طباعة/Excel/CSV) — مصدر واحد فلا تختلف الصيغ */
export const PROJECT_EXPENSE_LEDGER_HEADERS = [
  'التاريخ', 'مستند المصروف', 'فاتورة/مرجع المورد', 'المورد/الجهة', 'المصدر',
  'بيان البند', 'التصنيف', 'فئة التكلفة', 'بند BOQ', 'الكمية', 'السعر',
  'الصافي (5110)', 'الضريبة (2102)', 'الإجمالي', 'حالة الضريبة',
  'مدفوع المستند', 'آجل المستند', 'محتجز/مستقطع (2108/2112)', 'من المخزون (1103)', 'مصدر السداد', 'رقم القيد', 'ملاحظات المستند',
] as const

/** صف تصدير: مبالغ بوحدة العملة الكبرى كأرقام (decimals خانات) ليجمعها Excel.
 * مبالغ المدفوع/الآجل على مستوى المستند، لذا تُصدّر مرة واحدة فقط لكل مستند. */
export function projectExpenseLedgerExportRow(row: ProjectExpenseLedgerRow, decimals: number, includeDocumentTotals = true): (string | number)[] {
  const money = (m: number) => Math.round((m / 10 ** decimals) * 10 ** decimals) / 10 ** decimals
  return [
    row.date, row.expenseNumber, row.invoiceRef, row.supplierName, row.sourceLabel,
    row.lineDescription, row.categoryName, row.kindName, row.boqLabel, row.qty, money(row.unitPriceMinor),
    money(row.netMinor), money(row.vatMinor), money(row.grossMinor), row.taxLabel,
    includeDocumentTotals ? money(row.docPaidMinor) : 0,
    includeDocumentTotals ? money(row.docDueMinor) : 0,
    includeDocumentTotals ? money(row.docWithheldMinor) : 0,
    includeDocumentTotals ? money(row.docStockMinor) : 0,
    row.paymentSourceLabel, row.journalEntryNumber, row.docDescription,
  ]
}

/** يصدر الإجمالي المدفوع/الآجل مرة واحدة فقط لكل مستند متعدد البنود. */
export function projectExpenseLedgerExportRows(rows: readonly ProjectExpenseLedgerRow[], decimals: number): (string | number)[][] {
  const exportedDocumentTotals = new Set<number>()
  return rows.map((row) => {
    const includeDocumentTotals = !exportedDocumentTotals.has(row.costId)
    exportedDocumentTotals.add(row.costId)
    return projectExpenseLedgerExportRow(row, decimals, includeDocumentTotals)
  })
}
