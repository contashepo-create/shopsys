/**
 * إيجار المعدات الثقيلة (المرحلة 6 — القرار 13):
 * العقد وحدة العمل: معدة × أيام × سعر يومي + تأمين مسترد.
 * قيد الفتح: تحصيل (خزينة/عملاء) مقابل إيراد إيجار 4104 + ض.ق.م 2102
 * + تأمينات مستردة 2103 (التزام). قيد الإقفال: ردّ التأمين من الخزينة،
 * مع إمكان الخصم منه (أضرار) يُعترف به إيراداً في 4104.
 * نواة خالصة بلا واجهات — كل الأموال أعداد صحيحة (Minor).
 */
import type { Minor } from './money.ts'
import { assertBalanced, type JournalLine } from './ledger.ts'
import { addCalendarMonths, localDateIso, offsetSuffix } from './time.ts'

export type RentalPaymentMode = 'cash' | 'credit' | 'mixed'
export type RentalBillingMode = 'reference' | 'upfront'
export type ExpenseBearer = 'owner' | 'customer'
export type EquipmentCostLayer = 'direct' | 'indirect' | 'driver'

export interface RentalResponsibilityMatrix {
  fuel: ExpenseBearer
  operator: ExpenseBearer
  transport: ExpenseBearer
  maintenance: ExpenseBearer
  damage: ExpenseBearer
}

export const DEFAULT_RENTAL_RESPONSIBILITY: RentalResponsibilityMatrix = {
  fuel: 'customer',
  operator: 'owner',
  transport: 'customer',
  maintenance: 'owner',
  damage: 'customer',
}

export const RENTAL_RESPONSIBILITY_LABELS: Record<keyof RentalResponsibilityMatrix, string> = {
  fuel: 'الوقود والسولار',
  operator: 'أجر السائق / المشغّل',
  transport: 'نقل المعدة (ذهاب وعودة)',
  maintenance: 'الصيانة الدورية والطارئة',
  damage: 'التلفيات وسوء الاستخدام',
}

export const EXPENSE_BEARER_LABELS: Record<ExpenseBearer, string> = {
  owner: 'على المالك (الشركة)',
  customer: 'على المستأجر (العميل)',
}

export const COST_LAYER_LABELS: Record<EquipmentCostLayer, string> = {
  direct: 'مباشر على المعدة',
  indirect: 'غير مباشر / عام',
  driver: 'أجور ومصاريف السائق',
}

/** فاتورة إيجار دورية/شهرية مرتبطة بعقد إيجار مرجعي */
export interface RentalInvoice {
  id: number
  invoiceNumber: string
  contractId: number
  equipmentId: number | null
  customerId: number | null
  customerName: string
  periodLabel: string
  date: string
  dueDate?: string
  qty: number
  unitRateMinor: Minor
  netMinor: Minor
  vatPercent: number
  vatMinor: Minor
  totalMinor: Minor
  payment: RentalPaymentMode
  paidNowMinor: Minor
  treasury?: string
  journalEntryId: number
  notes?: string
}

export interface RentalInput {
  equipmentName: string
  days: number
  dailyRateMinor: Minor
  depositMinor: Minor // تأمين مسترد — لا يدخل الإيراد
  payment: RentalPaymentMode // تحصيل قيمة الإيجار (التأمين نقدي دائماً)
  /** ما يُقبض من قيمة الإيجار الآن عند «مدفوع + آجل» */
  paidMinor?: Minor
  vatPercent: number // تُضاف فوق قيمة الإيجار
}

export interface RentalTotals {
  rentMinor: Minor // days × dailyRate
  vatMinor: Minor
  grandMinor: Minor // rent + vat (المستحق عن الإيجار)
  depositMinor: Minor
  collectCashMinor: Minor // ما يُقبض نقداً عند الفتح
  collectCreditMinor: Minor // ما يُقيَّد على حساب العميل
}

const isPosInt = (n: number) => Number.isInteger(n) && n >= 0

/** تحقق شامل قبل أي حساب — يعيد قائمة أخطاء عربية (فارغة = سليم) */
export function validateRental(input: RentalInput): string[] {
  const errors: string[] = []
  if (!input.equipmentName.trim()) errors.push('حدد المعدة')
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > 3650) errors.push('مدة الإيجار بين يوم و3650 يوماً')
  if (!isPosInt(input.dailyRateMinor) || input.dailyRateMinor <= 0) errors.push('السعر اليومي يجب أن يكون موجباً')
  if (!isPosInt(input.depositMinor)) errors.push('التأمين لا يكون سالباً')
  if (input.vatPercent < 0 || input.vatPercent > 100) errors.push('نسبة الضريبة بين 0 و100')

  // الدفع المختلط يخص قيمة الإيجار فقط؛ التأمين يُقبض حالاً ولا يدخل هذا الحقل.
  if (input.paidMinor != null && !isPosInt(input.paidMinor)) errors.push('المدفوع من الإيجار يجب أن يكون رقماً صحيحاً غير سالب')
  if (Number.isInteger(input.days) && input.days >= 1 && isPosInt(input.dailyRateMinor) && input.dailyRateMinor > 0 && input.vatPercent >= 0 && input.vatPercent <= 100) {
    const grandMinor = Math.round(input.dailyRateMinor * input.days) + Math.round((input.dailyRateMinor * input.days * input.vatPercent) / 100)
    if (input.payment === 'cash' && input.paidMinor != null && input.paidMinor !== grandMinor) errors.push('الإيجار النقدي يُحصّل بالكامل')
    if (input.payment === 'credit' && input.paidMinor != null && input.paidMinor !== 0) errors.push('الإيجار الآجل لا يحتوي مدفوعاً حالياً')
    if (input.payment === 'mixed' && (input.paidMinor == null || input.paidMinor <= 0 || input.paidMinor >= grandMinor)) errors.push('الدفع المختلط يتطلب مدفوعاً حالياً أقل من إجمالي الإيجار')
  } else if (input.payment === 'mixed' && input.paidMinor == null) {
    errors.push('حدد المدفوع الحالي للدفع المختلط')
  }
  return errors
}

/** إجماليات العقد — التأمين يُقبض نقداً دائماً، والإيجار حسب طريقة السداد */
export function computeRentalTotals(input: RentalInput): RentalTotals {
  const rentMinor = Math.round(input.dailyRateMinor * input.days)
  const vatMinor = Math.round((rentMinor * input.vatPercent) / 100)
  const grandMinor = rentMinor + vatMinor
  const paidRentMinor = input.paidMinor ?? (input.payment === 'cash' ? grandMinor : 0)
  if (!Number.isInteger(paidRentMinor) || paidRentMinor < 0 || paidRentMinor > grandMinor) throw new Error('المحصل من الإيجار بين صفر وإجماليه')
  if (input.payment === 'cash' && paidRentMinor !== grandMinor) throw new Error('الإيجار النقدي يُحصّل بالكامل')
  if (input.payment === 'credit' && paidRentMinor !== 0) throw new Error('الإيجار الآجل لا يحتوي مدفوعاً حالياً')
  if (input.payment === 'mixed' && (paidRentMinor <= 0 || paidRentMinor >= grandMinor)) throw new Error('الدفع المختلط يتطلب مدفوعاً حالياً أقل من إجمالي الإيجار')
  return {
    rentMinor,
    vatMinor,
    grandMinor,
    depositMinor: input.depositMinor,
    collectCashMinor: paidRentMinor + input.depositMinor,
    collectCreditMinor: grandMinor - paidRentMinor,
  }
}

/**
 * قيد فتح العقد المتوازن:
 *   من ح/ 1101 الخزينة (النقدي + التأمين) و/أو 1104 العملاء (الآجل)
 *     إلى ح/ 4104 إيراد إيجار معدات (rent)
 *     إلى ح/ 2102 ض.ق.م (vat)
 *     إلى ح/ 2103 تأمينات مستردة (deposit — التزام لا إيراد)
 */
export function buildRentalOpenEntry(totals: RentalTotals, label: string, treasury = '1101'): JournalLine[] {
  if (totals.rentMinor <= 0) throw new Error('قيمة الإيجار يجب أن تكون موجبة')
  const lines: JournalLine[] = []
  if (totals.collectCashMinor > 0) lines.push({ accountCode: treasury, debit: totals.collectCashMinor, credit: 0, note: `تحصيل ${label}` })
  if (totals.collectCreditMinor > 0) lines.push({ accountCode: '1104', debit: totals.collectCreditMinor, credit: 0, note: `آجل ${label}` })
  lines.push({ accountCode: '4104', debit: 0, credit: totals.rentMinor, note: 'إيراد إيجار معدات' })
  if (totals.vatMinor > 0) lines.push({ accountCode: '2102', debit: 0, credit: totals.vatMinor, note: 'ض.ق.م' })
  if (totals.depositMinor > 0) lines.push({ accountCode: '2103', debit: 0, credit: totals.depositMinor, note: 'تأمين مسترد' })
  assertBalanced(lines)
  return lines
}

/**
 * قيد إقفال العقد (ردّ التأمين):
 *   من ح/ 2103 تأمينات مستردة (كامل التأمين — تصفية الالتزام)
 *     إلى ح/ 1101 الخزينة (المردود للعميل)
 *     إلى ح/ 4104 إيراد إيجار (المخصوم أضراراً/غرامة — يُعترف به إيراداً)
 * يعيد null إذا لا تأمين أصلاً (لا حاجة لقيد).
 */
export function buildRentalCloseEntry(depositMinor: Minor, deductMinor: Minor, label: string, treasury = '1101'): JournalLine[] | null {
  if (!isPosInt(depositMinor) || !isPosInt(deductMinor)) throw new Error('قيم التأمين والخصم لا تكون سالبة')
  if (deductMinor > depositMinor) throw new Error('الخصم لا يتجاوز التأمين المحصَّل')
  if (depositMinor === 0) return null
  const refund = depositMinor - deductMinor
  const lines: JournalLine[] = [
    { accountCode: '2103', debit: depositMinor, credit: 0, note: `تصفية تأمين ${label}` },
  ]
  if (refund > 0) lines.push({ accountCode: treasury, debit: 0, credit: refund, note: 'ردّ التأمين للعميل' })
  if (deductMinor > 0) lines.push({ accountCode: '4104', debit: 0, credit: deductMinor, note: 'خصم من التأمين (أضرار/غرامة)' })
  assertBalanced(lines)
  return lines
}

/* ─── تقرير الإيجارات ─── */

export interface RentalReportRow {
  contractId: number
  contractNumber: string
  date: string
  customerId: number | null
  equipmentName: string
  days: number
  rentMinor: Minor
  depositMinor: Minor
  status: 'active' | 'closed'
}

export function rentalReport(
  contracts: {
    id: number
    contractNumber: string
    date: string
    customerId: number | null
    equipmentName: string
    days: number
    status: 'active' | 'closed'
    totals: RentalTotals
  }[],
  period: { from: string; to: string },
): { rows: RentalReportRow[]; totalRentMinor: Minor; activeCount: number; heldDepositsMinor: Minor } {
  const rows: RentalReportRow[] = []
  for (const c of contracts) {
    const d = c.date.slice(0, 10)
    if (d < period.from || d > period.to) continue
    rows.push({
      contractId: c.id,
      contractNumber: c.contractNumber,
      date: d,
      customerId: c.customerId,
      equipmentName: c.equipmentName,
      days: c.days,
      rentMinor: c.totals.rentMinor,
      depositMinor: c.totals.depositMinor,
      status: c.status,
    })
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.contractId - b.contractId))
  return {
    rows,
    totalRentMinor: rows.reduce((a, r) => a + r.rentMinor, 0),
    activeCount: rows.filter((r) => r.status === 'active').length,
    // التأمينات المحتجزة = تأمينات العقود النشطة فقط (المقفلة صُفّيت)
    heldDepositsMinor: rows.filter((r) => r.status === 'active').reduce((a, r) => a + r.depositMinor, 0),
  }
}

/* ─── معدل الاستغلال (نمط Point of Rental/EZRentOut: utilization rate) ───
   نسبة الأيام المؤجَّرة من أيام الفترة لكل معدة — المعدة الراكدة تظهر فوراً */

export interface UtilizationRow {
  equipmentId: number
  equipmentName: string
  rentedDays: number
  periodDays: number
  utilizationPercent: number // 0..100
  revenueMinor: Minor
}

export function utilizationReport(
  contracts: {
    equipmentId: number | null
    equipmentName: string
    date: string
    days: number
    rateType?: 'hourly' | 'daily' | 'monthly'
    totals: RentalTotals
  }[],
  equipment: { id: number; nameAr: string; isActive?: boolean }[],
  period: { from: string; to: string },
): UtilizationRow[] {
  const periodDays = Math.max(1, daysBetweenIso(period.from, period.to) + 1)
  const rows: UtilizationRow[] = []
  for (const eq of equipment) {
    if (eq.isActive === false) continue
    let rented = 0
    let revenue = 0
    for (const c of contracts) {
      if (c.equipmentId !== eq.id) continue
      // مدة العقد بالأيام (الساعي: نسبة من يوم، الشهري: 30 يوماً للوحدة)
      const contractDays = (c.rateType ?? 'daily') === 'hourly' ? c.days / 24 : (c.rateType ?? 'daily') === 'monthly' ? c.days * 30 : c.days
      const start = c.date.slice(0, 10)
      const end = rentalExpectedEnd(c.date, c.days, c.rateType ?? 'daily').slice(0, 10)
      // التقاطع مع الفترة
      const s0 = start > period.from ? start : period.from
      const e0 = end < period.to ? end : period.to
      if (s0 > e0) continue
      const overlap = Math.min(contractDays, daysBetweenIso(s0, e0) + 1)
      rented += overlap
      revenue += c.totals.rentMinor
    }
    rows.push({
      equipmentId: eq.id,
      equipmentName: eq.nameAr,
      rentedDays: Math.round(rented * 10) / 10,
      periodDays,
      utilizationPercent: Math.min(100, Math.round((rented / periodDays) * 100)),
      revenueMinor: revenue,
    })
  }
  rows.sort((a, b) => b.utilizationPercent - a.utilizationPercent)
  return rows
}

function daysBetweenIso(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)
}

/* ─── جولة مراجعة إيجار المعدات (الطلبات 6–9): تجاوز المدة ─── */

/** نهاية العقد المتوقعة حسب نوع التسعير: ساعات تُحوَّل زمنياً، أيام وأشهر تقويمياً */
export function rentalExpectedEnd(dateIso: string, units: number, rateType: 'hourly' | 'daily' | 'monthly'): string {
  const d = new Date(dateIso)
  if (Number.isNaN(d.getTime())) return dateIso
  if (rateType === 'hourly') d.setTime(d.getTime() + units * 3_600_000)
  else if (rateType === 'daily') d.setDate(d.getDate() + units)
  else {
    // شهري تقويمي: 31 يناير + شهر = 28/29 فبراير لا 3 مارس
    const clock = /T\d{2}:\d{2}/.test(dateIso) ? dateIso.slice(10, 19) : 'T00:00:00'
    const endDay = addCalendarMonths(localDateIso(dateIso), units)
    return `${endDay}${clock}.000${offsetSuffix(new Date(`${endDay}${clock}`))}`
  }
  return d.toISOString()
}

/** عقد نشط تجاوزت الساعةُ الحالية نهايتَه المتوقعة = متأخر عن الإرجاع */
export function isRentalOverdue(
  contract: { status: string; date: string; days: number; rateType?: 'hourly' | 'daily' | 'monthly' },
  nowIso: string,
): boolean {
  if (contract.status !== 'active') return false
  const end = rentalExpectedEnd(contract.date, contract.days, contract.rateType ?? 'daily')
  // مقارنة لحظات لا نصوص: الطرفان قد يحملان إزاحتين مختلفتين (+03:00 مقابل Z)،
  // والمقارنة النصية كانت تُخطئ بفارق ساعات عند حدود اليوم.
  const endMs = Date.parse(end)
  const nowMs = Date.parse(nowIso)
  if (Number.isNaN(endMs) || Number.isNaN(nowMs)) return nowIso > end
  return nowMs > endMs
}

/* ─── فاتورة إيجار للعميل (طلب المالك — «كيف أصدر فاتورة لمستأجر المعدات كي يسدد إيجاره؟») ─── */

/** سطر في فاتورة الإيجار — نفس شكل سطور فاتورة البيع */
export interface RentalInvoiceRow {
  nameAr: string
  qty: number
  unitPriceMinor: Minor
  totalMinor: Minor
}

/**
 * فاتورة الإيجار كوثيقة استحقاق يسدّد منها المستأجر:
 * - السطر الأول: إيجار المدة المحجوزة (وحدات × تعرفة).
 * - سطر التجاوز عند الإقفال (ساعات عدّاد أو مدة إرجاع متأخرة) إن وُجد.
 * - الإجمالي = إيجار + ض.ق.م + تجاوز + ضريبته (نفس نسبة العقد).
 * - المتبقي = ما قُيِّد على ذمة العميل (1104): آجل الفتح + التجاوز
 *   (العقد النقدي وحده يقبض التجاوز من الخزينة — buildExtraUsageEntry).
 * - التأمين المحتجز (2103) التزام مستقل لا يدخل الاستحقاق — يُذكر في
 *   تذييل الفاتورة ويُرد عند الإقفال، فلا يُخلط بدين الإيجار.
 */
export interface RentalInvoiceDoc {
  rows: RentalInvoiceRow[]
  totalMinor: Minor
  paidMinor: Minor
  dueMinor: Minor
  depositMinor: Minor
}

const RATE_UNIT_AR: Record<'hourly' | 'daily' | 'monthly', string> = { hourly: 'ساعة', daily: 'يوم', monthly: 'شهر' }

export function rentalInvoiceDoc(contract: {
  equipmentName: string
  contractNumber: string
  days: number
  dailyRateMinor: number
  rateType?: 'hourly' | 'daily' | 'monthly'
  payment: RentalPaymentMode
  vatPercent: number
  totals: RentalTotals
  extraMinor: number
}): RentalInvoiceDoc {
  const rt = contract.rateType ?? 'daily'
  const unit = RATE_UNIT_AR[rt]
  const rows: RentalInvoiceRow[] = [{
    nameAr: `إيجار ${contract.equipmentName} — ${contract.days} ${unit} × التعرفة`,
    qty: contract.days,
    unitPriceMinor: contract.dailyRateMinor,
    totalMinor: contract.totals.rentMinor,
  }]
  if (contract.extraMinor > 0) {
    rows.push({
      nameAr: `تجاوز استخدام عند الإقفال (${rt === 'hourly' ? 'قراءة عدّاد' : 'مدة إرجاع'} — ${contract.contractNumber})`,
      qty: 1,
      unitPriceMinor: contract.extraMinor,
      totalMinor: contract.extraMinor,
    })
  }
  const extraVatMinor = Math.round((contract.extraMinor * contract.vatPercent) / 100)
  const totalMinor = contract.totals.grandMinor + contract.extraMinor + extraVatMinor
  // التجاوز يقيَّد على ذمة العميل إلا في العقد النقدي (نفس قاعدة buildExtraUsageEntry)
  const dueMinor = contract.totals.collectCreditMinor + (contract.payment !== 'cash' ? contract.extraMinor + extraVatMinor : 0)
  return {
    rows,
    totalMinor,
    paidMinor: totalMinor - dueMinor,
    dueMinor,
    depositMinor: contract.totals.depositMinor,
  }
}

/**
 * الإيراد الصافي للعقد كما يثبته الدفتر — مصدر واحد لكل تقارير التأجير وربحية المعدات:
 *   (الإيجار المثبت: قيد الفتح، أو فواتير الوضع المرجعي بوصافيها) + التجاوز (قيد تسوية الاستخدام)
 *   + خصم التأمين (أضرار/غرامة يُعترف بها إيراداً في 4104 بقيد الإقفال)
 *   − المرتجع **الصافي**: `refundedMinor` شامل حصته الضريبية (`refundedTaxMinor` تُعكس على 2102 وحدها).
 * كانت المسارات تطرح المرتجع بإجماليه من إيراد صافٍ (تحتقييم بحصة الضريبة)، وربحية المعدة
 * كانت تُسقط خصم التأمين — فخالف التقرير الدفتر (4104 − 4102) في الحالتين.
 * سجل مرتجع قديم بلا `refundedTaxMinor` يُطرح بإجماليه كما كان — لا تُخمَّن له حصة ضريبة.
 */
export function rentalContractRevenueMinor(
  contract: { billingMode?: RentalBillingMode; totals: RentalTotals; extraMinor: number; deductMinor?: number; refundedMinor?: number; refundedTaxMinor?: number },
  invoiceNetMinor: number,
): Minor {
  const rent = contract.billingMode === 'reference' ? invoiceNetMinor : contract.totals.rentMinor
  const refundedNet = Math.max(0, (contract.refundedMinor ?? 0) - (contract.refundedTaxMinor ?? 0))
  return rent + contract.extraMinor + (contract.deductMinor ?? 0) - refundedNet
}

/**
 * قيد تحصيل تأمين مسترد فقط عند فتح عقد إيجار مرجعي (بدون إثبات إيراد مسبق — الإيراد يُثبت بالفواتير الدورية).
 * يعيد null إذا كان التأمين صفراً.
 */
export function buildReferenceDepositEntry(depositMinor: Minor, label: string, treasury = '1101'): JournalLine[] | null {
  if (!isPosInt(depositMinor)) throw new Error('التأمين لا يكون سالباً')
  if (depositMinor === 0) return null
  const lines: JournalLine[] = [
    { accountCode: treasury, debit: depositMinor, credit: 0, note: `تحصيل تأمين عقد مرجعي ${label}` },
    { accountCode: '2103', debit: 0, credit: depositMinor, note: `تأمين مسترد ${label}` },
  ]
  assertBalanced(lines)
  return lines
}

/**
 * قيد فاتورة إيجار دورية/شهرية مرتبطة بعقد مرجعي:
 * - الإيراد على 4104 + الضريبة (إن وجدت) على 2102
 * - المدين: 1104 العملاء (آجل) أو الخزينة (نقدي) أو مختلط
 */
export function buildRentalInvoiceEntry(args: {
  invoiceNumber: string
  contractNumber: string
  equipmentName: string
  customerName: string
  periodLabel: string
  netMinor: Minor
  vatMinor: Minor
  payment: RentalPaymentMode
  paidNowMinor: Minor
  treasuryAccount: string
}): JournalLine[] {
  if (args.netMinor <= 0) throw new Error('صافي الفاتورة الدورية يجب أن يكون أكبر من صفر')
  const totalMinor = args.netMinor + args.vatMinor
  const lines: JournalLine[] = []
  if (args.payment === 'cash') {
    lines.push({
      accountCode: args.treasuryAccount,
      debit: totalMinor,
      credit: 0,
      note: `تحصيل فاتورة إيجار ${args.invoiceNumber} (${args.periodLabel})`,
    })
  } else if (args.payment === 'credit') {
    lines.push({
      accountCode: '1104',
      debit: totalMinor,
      credit: 0,
      note: `استحقاق فاتورة إيجار ${args.invoiceNumber} (${args.periodLabel}) على ${args.customerName}`,
    })
  } else {
    const paid = Math.max(0, Math.min(totalMinor, args.paidNowMinor))
    const creditPart = totalMinor - paid
    if (paid > 0) {
      lines.push({
        accountCode: args.treasuryAccount,
        debit: paid,
        credit: 0,
        note: `تحصيل فوري من فاتورة إيجار ${args.invoiceNumber}`,
      })
    }
    if (creditPart > 0) {
      lines.push({
        accountCode: '1104',
        debit: creditPart,
        credit: 0,
        note: `المتبقي الآجل من فاتورة إيجار ${args.invoiceNumber} على ${args.customerName}`,
      })
    }
  }
  lines.push({
    accountCode: '4104',
    debit: 0,
    credit: args.netMinor,
    note: `إيراد إيجار معدة ${args.equipmentName} — عقد ${args.contractNumber} (${args.periodLabel})`,
  })
  if (args.vatMinor > 0) {
    lines.push({
      accountCode: '2102',
      debit: 0,
      credit: args.vatMinor,
      note: `ض.ق.م فاتورة إيجار ${args.invoiceNumber}`,
    })
  }
  assertBalanced(lines)
  assertBalanced(lines)
  return lines
}
