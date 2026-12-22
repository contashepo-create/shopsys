/**
 * الفواتير البيع الإضافية المرتبطة بمشروع المقاولات داخل ربحية المشروع — البند 2 (الفجوة 4 في «مراجعة المشاريع
 * وضريبة السعودية»).
 *
 * الوضع قبل التعديل: بطاقة ربح المشروع (`getProjectProfit`) وWIP كانتا **تتحجبان كلياً** بمجرد وجود فاتورة بيع
 * إضافية مربوطة بالمشروع (`sale.projectId` مع `projectBilling !== 'documentation'`) لأن البطاقة تحتسب صافي
 * المستخلصات وتكاليفها فقط، وحارس السقف (`computeProjectBillingGuard`) كان يحسب صافي هذه الفواتير ومرتجعاتها
 * ضمن سقف العقد بالفعل — أي أن النظام يثق بها للسقف ويخفي الربح بسببها.
 *
 * المبدأ الآن: الربح يُعرض **كاملاً** عندما تُطابق كل فاتورة إضافية وكل مرتجع لها قيده في الدفتر بالقرش، ويبقى
 * محجوباً برسالة دقيقة عندما تختلف — «لا تُعرض أرقام ناقصة» كما كان، لكن الحجب صار للفواتير غير المطابَقة فقط.
 * - الإيراد = Σ حركات الحسابات 4xxx (دائن − مدين) في قيد الفاتورة وقيود مرتجعاتها (4101 مبيعات، 4102 مرتجعات،
 *   4110 تنازل العميل عن الرد) — أي صافي الإيراد كما يراه الدفتر.
 * - التكلفة = Σ حركات الحسابات 5xxx (مدين − دائن) في القيود نفسها (5101 تكلفة مبيعات، 5111 هالك المرتجع،
 *   والمصروفات الداخلية للفاتورة لأنها صدرت معها للمشروع).
 * - المطابقة: 4101 بالدفتر = `totals.taxBaseMinor` بالفاتورة · 5101 بالدفتر = `totals.cogsMinor`؛ وللمرتجع:
 *   4102 = `totals.taxBaseMinor` و5101 = `totals.cogsMinor`. القيد المعين هو `journalEntryId` على المستند، سارٍ
 *   (غير معكوس) ونوعه/sourceId يطابقان المستند — قيد معدَّل معكوس لا يُقرأ.
 * - فواتير «التوثيق» لا إيراد لها (المال نشأ بالمستخلص) فتُتجاهل؛ وفواتير المشاريع الأخرى لا تدخل.
 * هذا عرض محاسبي قابل للمراجعة وليس اعتماداً لتحقق شروط IFRS 15 في العقد — انظر
 * `docs/ربح-المشروع-والفواتير-الإضافية.md`.
 */
import { FinancialDataReviewError } from './financialDataReview.ts'

/** أقل ما تحتاجه المطابقة من المستندات والقيود — أنواع بنيوية لا تستورد من طبقة البيانات. */
export interface AdditionalSaleLike {
  id: number
  invoiceNumber?: string
  projectId?: number | null
  projectBilling?: string | null
  journalEntryId?: number | null
  totals: { taxBaseMinor: number; cogsMinor: number }
}
export interface AdditionalReturnLike {
  id: number
  returnNumber?: string
  saleId: number
  journalEntryId?: number | null
  totals: { taxBaseMinor: number; cogsMinor: number }
}
export interface AdditionalJournalEntryLike {
  id: number
  sourceType?: string
  sourceId?: number | null
  reversedByEntryId?: number | null
  lines: readonly { accountCode: string; debit: number; credit: number }[]
}

export interface ProjectAdditionalSaleRow {
  saleId: number
  invoiceNumber: string
  revenueMinor: number // صافي الإيراد بالدفتر للفاتورة ومرتجعاتها
  costMinor: number // صافي التكلفة بالدفتر للفاتورة ومرتجعاتها
  returnsCount: number
}

export interface ProjectAdditionalSales {
  salesCount: number
  returnsCount: number
  revenueMinor: number
  costMinor: number
  bySale: ProjectAdditionalSaleRow[]
}

const sumBy = (entry: AdditionalJournalEntryLike, pred: (code: string) => boolean) => entry.lines.reduce((acc, l) => (pred(l.accountCode) ? acc + (l.credit - l.debit) : acc), 0)
const isRevenue = (code: string) => code.startsWith('4')
const isExpense = (code: string) => code.startsWith('5')
const label = (sale: AdditionalSaleLike) => sale.invoiceNumber?.trim() || `#${sale.id}`
/** يرمي دائماً — التصريح كدالة (لا const) ليعرف TypeScript أن ما بعده لا يُنفَّذ. */
function review(detail: string): never { throw new FinancialDataReviewError('ربح المشروع', `فواتير المشروع الإضافية — ${detail}`) }

function liveEntry(entryId: number | null | undefined, journal: ReadonlyMap<number, AdditionalJournalEntryLike>, expectedType: 'sale' | 'sale_return', sourceId: number, what: string): AdditionalJournalEntryLike {
  const entry = entryId == null ? undefined : journal.get(entryId)
  if (!entry) review(`${what} بلا قيد في الدفتر (journalEntryId ${entryId ?? 'فارغ'}) — راجع المستند`)
  if (entry.sourceType !== expectedType || entry.sourceId !== sourceId) review(`${what} تشير إلى قيد #${entry.id} من نوع ${entry.sourceType ?? 'بلا نوع'} لمستند #${entry.sourceId ?? '—'} لا إلى قيدها — راجع المستند`)
  if (entry.reversedByEntryId != null) review(`${what} قيدها معكوس بالقيد #${entry.reversedByEntryId} ولا يوجد قيد ساري — راجع تعديل الفاتورة`)
  return entry
}

/**
 * يحل صافي إيراد وتكلفة الفواتير الإضافية للمشروع ومرتجعاتها من الدفتر مع مطابقة كل مستند بقيدة.
 * يرمي `FinancialDataReviewError` برسالة محددة عند أول مستند لا يطابق قيده — فلا يُعرض ربح ناقص.
 */
export function projectAdditionalSales(
  projectId: number,
  sales: readonly AdditionalSaleLike[],
  saleReturns: readonly AdditionalReturnLike[],
  journal: ReadonlyMap<number, AdditionalJournalEntryLike>,
): ProjectAdditionalSales {
  const extra = sales.filter((s) => s.projectId === projectId && s.projectBilling !== 'documentation')
  const result: ProjectAdditionalSales = { salesCount: extra.length, returnsCount: 0, revenueMinor: 0, costMinor: 0, bySale: [] }
  for (const sale of extra) {
    const what = `فاتورة ${label(sale)}`
    const entry = liveEntry(sale.journalEntryId, journal, 'sale', sale.id, what)
    let revenue = sumBy(entry, isRevenue)
    let cost = -sumBy(entry, isExpense)
    // المطابقة بالمستند: 4101 = الأساس الضريبي للفاتورة · 5101 = تكلفة البضاعة المباعة
    const ledgerSales = sumBy(entry, (c) => c === '4101')
    if (ledgerSales !== sale.totals.taxBaseMinor) review(`${what}: مبيعات 4101 بالدفتر ${ledgerSales} ولا تطابق مستند الفاتورة ${sale.totals.taxBaseMinor}`)
    const ledgerCogs = -sumBy(entry, (c) => c === '5101')
    if (ledgerCogs !== sale.totals.cogsMinor) review(`${what}: تكلفة المبيعات 5101 بالدفتر ${ledgerCogs} ولا تطابق مستند الفاتورة ${sale.totals.cogsMinor}`)
    let returnsCount = 0
    for (const ret of saleReturns.filter((r) => r.saleId === sale.id)) {
      returnsCount++
      const retWhat = `مرتجع ${ret.returnNumber?.trim() || `#${ret.id}`} للفاتورة ${label(sale)}`
      const retEntry = liveEntry(ret.journalEntryId, journal, 'sale_return', ret.id, retWhat)
      const retSales = -sumBy(retEntry, (c) => c === '4102')
      if (retSales !== ret.totals.taxBaseMinor) review(`${retWhat}: مرتجعات المبيعات 4102 بالدفتر ${retSales} ولا تطابق مستند المرتجع ${ret.totals.taxBaseMinor}`)
      const retCogs = sumBy(retEntry, (c) => c === '5101')
      if (retCogs !== ret.totals.cogsMinor) review(`${retWhat}: تكلفة المبيعات 5101 بالدفتر ${retCogs} ولا تطابق مستند المرتجع ${ret.totals.cogsMinor}`)
      revenue += sumBy(retEntry, isRevenue)
      cost += -sumBy(retEntry, isExpense)
    }
    result.revenueMinor += revenue
    result.costMinor += cost
    result.returnsCount += returnsCount
    result.bySale.push({ saleId: sale.id, invoiceNumber: label(sale), revenueMinor: revenue, costMinor: cost, returnsCount })
  }
  return result
}
