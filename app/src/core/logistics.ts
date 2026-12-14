/**
 * اللوجستيات (النقلات) — ShopSys (المرحلة 6)
 * ─────────────────────────────────────────────
 * المفاهيم منقولة ومكيّفة من مشروع logistics-web (القرار 13):
 * - النقلة وحدة العمل: من/إلى، مركبة، سائق، عدد × سعر النقلة، أرقام حاويات
 * - مصاريف النقلة بمصادر تمويل: نقدي (من الخزينة فوراً)،
 *   على العميل (تُضاف لفاتورته)، آجل (ذمة مورد/محطة)
 * - ربحية لكل نقلة: الإيراد − المصاريف المباشرة والآجلة
 * كل نقلة تُرحَّل بقيد واحد متوازن بنيوياً في الدفتر الموحد:
 *   4105 إيرادات نقلات / 5106 مصروفات نقلات (القرار 9)
 */
import type { Minor } from './money.ts'
import type { JournalLine } from './ledger.ts'
import { assertBalanced } from './ledger.ts'

/** مصدر تمويل مصروف النقلة (نمط logistics-web) */
export type TripExpenseSource = 'cash' | 'customer' | 'credit' | 'custody'

export interface TripExpenseInput {
  nameAr: string // سولار، كارت طريق، تفويج…
  qty: number
  unitAmountMinor: Minor
  source: TripExpenseSource
}

export interface TripExpenseComputed extends TripExpenseInput {
  amountMinor: Minor // qty × unitAmount
}

/** سطر بند خدمة نقل في فاتورة النقلة (صنف خدمي من المخزن + مسار + عدد النقلات + سعر النقلة + أرقام الحاويات تحت السطر) */
export interface TripServiceLine {
  itemId?: number | null
  serviceNameAr: string
  fromLoc?: string
  toLoc?: string
  qty: number // عدد النقلات في هذا السطر
  unitPriceMinor: Minor // سعر النقلة الواحدة
  containerNumbers: string[] // أرقام الحاويات لهذا السطر بحد أقصى qty
}

/** جهة تحمّل مصروف النقلة المستقل (قسم مصاريف النقلات) */
export type TripExpenseBearer = 'company' | 'customer'

/** طريقة سداد مصروف النقلة المستقل */
export type TripExpensePaymentSource = 'cash' | 'credit' | 'custody'

export const TRIP_EXPENSE_BEARER_LABELS: Record<TripExpenseBearer, string> = {
  company: 'داخلي على الشركة (5106 مصروفات نقلات — لا يظهر للعميل)',
  customer: 'محمّل على العميل (1104 ذمم العملاء — يظهر في حسابه وفاتورته)',
}

export const TRIP_EXPENSE_PAYMENT_LABELS: Record<TripExpensePaymentSource, string> = {
  cash: 'نقدي / بنكي الآن',
  credit: 'آجل (مستحق لاحقاً 2113)',
  custody: 'من عهدة موظف (1108)',
}

/** سجل مصروف نقلة مستقل في قسم «مصاريف النقلات» */
export interface TripExpenseRecord {
  id: number
  expenseNumber: string // TRE-0001
  tripId: number
  tripNumber: string
  vehicleId: number | null
  driverId: number | null
  customerId: number | null
  date: string
  nameAr: string
  qty: number
  unitAmountMinor: Minor
  amountMinor: Minor
  bearer: TripExpenseBearer
  paymentSource: TripExpensePaymentSource
  treasury: string
  custodyFileId: number | null
  journalEntryId: number
  reversedByEntryId?: number | null
  notes: string
}

export interface TripInput {
  fromLoc: string
  toLoc: string
  qty: number // عدد النقلات لنفس الوجهة
  unitPriceMinor: Minor // سعر النقلة الواحدة
  expenses: TripExpenseInput[]
  payment: 'cash' | 'credit' // تحصيل من العميل: نقدي أو على حسابه
  vatPercent: number // ضريبة مضافة على الإيراد (B2B — تضاف فوق السعر)
  containerNumbers: string[] // بحد أقصى qty
  /** بنود خدمات النقل (من أصناف المخزن الخدمية) — عند وجودها تُشتق منها القيم الإجمالية والحاويات */
  lines?: TripServiceLine[]
}

export interface TripTotals {
  baseMinor: Minor // qty × unitPrice
  billableMinor: Minor // مصاريف على العميل — تُضاف لإيراده
  revenueMinor: Minor // base + billable (وعاء الضريبة)
  vatMinor: Minor
  grandMinor: Minor // ما يُحصَّل من العميل = revenue + vat
  directCashMinor: Minor // مصاريف نقدية من الخزينة
  creditMinor: Minor // مصاريف آجلة — تستحق على 2113 (لا تلمس ذمم الموردين)
  custodyMinor: Minor // مصاريف مدفوعة من عهدة موظف (1108)
  costMinor: Minor // direct + credit + custody (تكلفة النقلة)
  profitMinor: Minor // revenue − cost (صافي ربح النقلة قبل غير المباشر)
}

const isPosInt = (n: number) => Number.isInteger(n) && n >= 0

/** تحقق شامل قبل أي حساب — يعيد قائمة أخطاء عربية (فارغة = سليم) */
export function validateTrip(input: TripInput): string[] {
  const errors: string[] = []
  if (input.lines && input.lines.length > 0) {
    input.lines.forEach((line, idx) => {
      const n = idx + 1
      if (!line.serviceNameAr.trim() && !(line.fromLoc?.trim() && line.toLoc?.trim())) {
        errors.push(`بند ${n}: اختر خدمة النقل أو حدد المسار`)
      }
      if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > 1000) {
        errors.push(`بند ${n}: عدد النقلات بين 1 و1000`)
      }
      if (!isPosInt(line.unitPriceMinor) || line.unitPriceMinor <= 0) {
        errors.push(`بند ${n}: سعر النقلة يجب أن يكون موجباً`)
      }
      if ((line.containerNumbers ?? []).filter((c) => c.trim()).length > line.qty) {
        errors.push(`بند ${n}: أرقام الحاويات لا تتجاوز عدد النقلات (${line.qty})`)
      }
    })
  } else {
    if (!input.fromLoc.trim()) errors.push('حدد جهة الانطلاق')
    if (!input.toLoc.trim()) errors.push('حدد جهة الوصول')
    if (!Number.isInteger(input.qty) || input.qty < 1 || input.qty > 1000) errors.push('عدد النقلات بين 1 و1000')
    if (!isPosInt(input.unitPriceMinor) || input.unitPriceMinor <= 0) errors.push('سعر النقلة يجب أن يكون موجباً')
    if (input.containerNumbers.filter((c) => c.trim()).length > input.qty) {
      errors.push('أرقام الحاويات لا تتجاوز عدد النقلات')
    }
  }
  if (input.vatPercent < 0 || input.vatPercent > 100) errors.push('نسبة الضريبة بين 0 و100')
  input.expenses.forEach((e, i) => {
    if (!e.nameAr.trim()) errors.push(`مصروف ${i + 1}: حدد البيان`)
    if (!(e.qty > 0)) errors.push(`مصروف ${i + 1}: العدد يجب أن يكون موجباً`)
    if (!isPosInt(e.unitAmountMinor) || e.unitAmountMinor <= 0) errors.push(`مصروف ${i + 1}: القيمة يجب أن تكون موجبة`)
    // تحصين: مصدر غير معروف كان يمر صامتاً فيختفي المصروف من التكلفة والقيد كلياً
    if (!(e.source in EXPENSE_SOURCE_LABELS)) errors.push(`مصروف ${i + 1}: مصدر الصرف غير معروف (${String(e.source)})`)
  })
  return errors
}

/** حساب إجماليات النقلة — أموال صحيحة (Minor) وتقريب نصف-لأعلى للضريبة */
export function computeTripTotals(input: TripInput): TripTotals {
  const expenses: TripExpenseComputed[] = (input.expenses ?? []).map((e) => ({
    ...e,
    amountMinor: Math.round(e.unitAmountMinor * e.qty),
  }))
  const baseMinor = input.lines && input.lines.length > 0
    ? input.lines.reduce((sum, l) => sum + Math.round(l.unitPriceMinor * l.qty), 0)
    : Math.round(input.unitPriceMinor * input.qty)
  const billableMinor = expenses.filter((e) => e.source === 'customer').reduce((a, e) => a + e.amountMinor, 0)
  const directCashMinor = expenses.filter((e) => e.source === 'cash').reduce((a, e) => a + e.amountMinor, 0)
  const creditMinor = expenses.filter((e) => e.source === 'credit').reduce((a, e) => a + e.amountMinor, 0)
  const custodyMinor = expenses.filter((e) => e.source === 'custody').reduce((a, e) => a + e.amountMinor, 0)
  const revenueMinor = baseMinor + billableMinor
  const vatMinor = Math.round((revenueMinor * input.vatPercent) / 100)
  const costMinor = directCashMinor + creditMinor + custodyMinor
  return {
    baseMinor,
    billableMinor,
    revenueMinor,
    vatMinor,
    grandMinor: revenueMinor + vatMinor,
    directCashMinor,
    creditMinor,
    custodyMinor,
    costMinor,
    profitMinor: revenueMinor - costMinor,
  }
}

/**
 * قيد النقلة الواحد المتوازن:
 *   من ح/ الخزينة أو العملاء (grand)      ← تحصيل الإيراد
 *     إلى ح/ 4105 إيرادات نقلات (revenue)
 *     إلى ح/ 2102 ض.ق.م (vat)
 *   من ح/ 5106 مصروفات نقلات (cost)       ← تكلفة النقلة
 *     إلى ح/ 1101 الخزينة (المصاريف النقدية)
 *     إلى ح/ 2101 الموردون (المصاريف الآجلة)
 */
export function buildTripEntry(totals: TripTotals, payment: 'cash' | 'credit', tripLabel: string, treasury = '1101', paidMinor?: Minor): JournalLine[] {
  if (totals.revenueMinor <= 0) throw new Error('إيراد النقلة يجب أن يكون موجباً')
  // التحصيل الجزئي (إصلاح المالك): نقدي = الكل الآن، آجل = صفر افتراضاً — أو مبلغ صريح بينهما
  const paid = paidMinor ?? (payment === 'cash' ? totals.grandMinor : 0)
  if (!Number.isInteger(paid) || paid < 0 || paid > totals.grandMinor) throw new Error('المحصَّل الآن بين صفر وإجمالي النقلة')
  const remainder = totals.grandMinor - paid
  const lines: JournalLine[] = []
  if (paid > 0) lines.push({ accountCode: treasury, debit: paid, credit: 0, note: `تحصيل نقدي ${tripLabel}` })
  if (remainder > 0) lines.push({ accountCode: '1104', debit: remainder, credit: 0, note: `مستحق على العميل ${tripLabel}` })
  lines.push({ accountCode: '4105', debit: 0, credit: totals.revenueMinor, note: 'إيراد نقلات' })
  if (totals.vatMinor > 0) lines.push({ accountCode: '2102', debit: 0, credit: totals.vatMinor, note: 'ض.ق.م' })
  if (totals.costMinor > 0) {
    lines.push({ accountCode: '5106', debit: totals.costMinor, credit: 0, note: 'مصاريف النقلة' })
    if (totals.directCashMinor > 0) lines.push({ accountCode: treasury, debit: 0, credit: totals.directCashMinor, note: 'مصاريف نقدية' })
    // إصلاح المالك: الآجل يستحق على 2113 «مصروفات نقلات مستحقة» — لا يلمس 2101 الموردين
    if (totals.creditMinor > 0) lines.push({ accountCode: '2113', debit: 0, credit: totals.creditMinor, note: 'مصاريف مستحقة تُدفع لاحقاً' })
    if (totals.custodyMinor > 0) lines.push({ accountCode: '1108', debit: 0, credit: totals.custodyMinor, note: 'مصاريف من عهدة موظف' })
  }
  assertBalanced(lines)
  return lines
}

/* ─── تقرير ربحية النقلات (نمط tripProfitsReport في logistics-web) ─── */

export interface TripProfitRow {
  tripId: number
  tripNumber: string
  date: string
  customerId: number | null
  route: string // «الرياض ← جدة»
  qty: number
  revenueMinor: Minor
  costMinor: Minor
  profitMinor: Minor
  marginPercent: number // نسبة الربح من الإيراد
}

export function tripProfitReport(
  trips: {
    id: number
    tripNumber: string
    date: string
    customerId: number | null
    fromLoc: string
    toLoc: string
    qty: number
    totals: TripTotals
  }[],
  period: { from: string; to: string },
): { rows: TripProfitRow[]; totalRevenueMinor: Minor; totalCostMinor: Minor; totalProfitMinor: Minor } {
  const rows: TripProfitRow[] = []
  for (const t of trips) {
    const d = t.date.slice(0, 10)
    if (d < period.from || d > period.to) continue
    rows.push({
      tripId: t.id,
      tripNumber: t.tripNumber,
      date: d,
      customerId: t.customerId,
      route: `${t.fromLoc} ← ${t.toLoc}`,
      qty: t.qty,
      revenueMinor: t.totals.revenueMinor,
      costMinor: t.totals.costMinor,
      profitMinor: t.totals.profitMinor,
      marginPercent: t.totals.revenueMinor > 0 ? Math.round((t.totals.profitMinor / t.totals.revenueMinor) * 1000) / 10 : 0,
    })
  }
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.tripId - b.tripId))
  return {
    rows,
    totalRevenueMinor: rows.reduce((a, r) => a + r.revenueMinor, 0),
    totalCostMinor: rows.reduce((a, r) => a + r.costMinor, 0),
    totalProfitMinor: rows.reduce((a, r) => a + r.profitMinor, 0),
  }
}

export const EXPENSE_SOURCE_LABELS: Record<TripExpenseSource, string> = {
  cash: 'نقدي من الخزينة',
  customer: 'على العميل (يُضاف لفاتورته)',
  credit: 'آجل (أدفعه لاحقاً)',
  custody: 'من عهدة موظف',
}


/* ─── مستحقات السائقين (سد فجوة أنظمة النقل): عمولة تُستحق بالرحلة وتُسوى مجمعة ─── */

/**
 * قيد استحقاق عمولة سائق عن رحلة: 5106 مصاريف نقلات مدين / 2111 مستحقات سائقين دائن.
 * لا نقدية تخرج الآن — تتجمع مستحقات السائق ثم تُسوى دفعة واحدة (أسبوعياً/شهرياً).
 */
export function buildDriverCommissionEntry(amountMinor: Minor, driverName: string, tripLabel: string): JournalLine[] {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new Error('عمولة السائق يجب أن تكون موجبة')
  const lines: JournalLine[] = [
    { accountCode: '5106', debit: amountMinor, credit: 0, note: `عمولة سائق ${driverName} — ${tripLabel}` },
    { accountCode: '2111', debit: 0, credit: amountMinor, note: 'استحقاق للسائق' },
  ]
  assertBalanced(lines)
  return lines
}

/** قيد تسوية مستحقات سائق مجمعة: 2111 مدين / خزينة دائن */
export function buildDriverSettlementEntry(totalMinor: Minor, driverName: string, treasury = '1101'): JournalLine[] {
  if (!Number.isInteger(totalMinor) || totalMinor <= 0) throw new Error('لا مستحقات غير مسواة لهذا السائق')
  const lines: JournalLine[] = [
    { accountCode: '2111', debit: totalMinor, credit: 0, note: `تسوية مستحقات ${driverName}` },
    { accountCode: treasury, debit: 0, credit: totalMinor, note: 'صرف نقدي للسائق' },
  ]
  assertBalanced(lines)
  return lines
}

/** مستحق واحد من دفتر مستحقات السائقين — صِنف خفيف يكفي لتجميع التنبيه المركزي */
export interface DriverDueRow {
  driverId: number
  tripId: number
  settled: boolean
  amountMinor: number
}

export interface UnsettledDriverDueGroup {
  driverId: number
  totalMinor: number
  tripCount: number
}

/**
 * تجميع مستحقات سائقين غير مسواة لكل سائق — نفس حساب getDriverDueBalance
 * بالضبط لكن كدالة خالصة قابلة لإعادة الاستخدام (سد فجوة تقرير النشاط #9 —
 * Immediate #2): البيانات موجودة ومعروضة أصلاً في شاشة النقلات، والفجوة أنها
 * غير مرفوعة لمركز التنبيهات المركزي — هذه الدالة تغذّي ذلك المركز فقط.
 */
export function unsettledDriverDues(dues: readonly DriverDueRow[]): UnsettledDriverDueGroup[] {
  const byDriver = new Map<number, { totalMinor: number; tripCount: number }>()
  for (const d of dues) {
    if (d.settled) continue
    const row = byDriver.get(d.driverId) ?? { totalMinor: 0, tripCount: 0 }
    row.totalMinor += d.amountMinor
    row.tripCount += 1
    byDriver.set(d.driverId, row)
  }
  return [...byDriver.entries()]
    .map(([driverId, row]) => ({ driverId, totalMinor: row.totalMinor, tripCount: row.tripCount }))
    .filter((row) => row.totalMinor > 0)
    .sort((a, b) => b.totalMinor - a.totalMinor)
}

/* ─── امتثال مركبات: رخصة/تأمين (سد فجوة تقرير النشاط #9 — Immediate #1) ─── */

export interface VehicleComplianceWarning {
  vehicleId: number
  vehiclePlate: string
  kind: 'license' | 'insurance'
  dueDate: string // YYYY-MM-DD
  daysLeft: number // سالب = منتهي فعلاً
}

/**
 * تنبيهات تجديد رخصة/تأمين مركبة على وشك الانتهاء أو منتهية بالفعل — نفس
 * نمط equipmentComplianceWarnings (core/rentalMeter.ts)، بلا أي تكامل GPS
 * حقيقي؛ مجرد تاريخين يُنبَّه قبل اقترابهما. يسد التناقض المباشر بين دليل
 * النشاط التشغيلي («تجديد التراخيص والتأمين له تنبيهات») وغياب أي حقل/تنبيه
 * فعلي في الكود قبل هذه الدفعة.
 */
export function vehicleComplianceWarnings(
  vehicles: readonly { id: number; plateNumber: string; licenseExpiryDate?: string | null; insuranceExpiryDate?: string | null }[],
  todayIso: string,
  warnDays = 30,
): VehicleComplianceWarning[] {
  const today = todayIso.slice(0, 10)
  const todayMs = Date.parse(`${today}T00:00:00Z`)
  const out: VehicleComplianceWarning[] = []
  for (const v of vehicles) {
    for (const [kind, date] of [['license', v.licenseExpiryDate], ['insurance', v.insuranceExpiryDate]] as const) {
      if (!date) continue
      const daysLeft = Math.round((Date.parse(`${date}T00:00:00Z`) - todayMs) / 86_400_000)
      if (daysLeft <= warnDays) out.push({ vehicleId: v.id, vehiclePlate: v.plateNumber, kind, dueDate: date, daysLeft })
    }
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft)
}

/* ─── تحليل استهلاك الوقود لكل مركبة (سد فجوة تقرير النشاط #9 — Future #2) ─── */

/** كلمات مفتاحية تمييز مصروف الوقود ضمن مصاريف النقلة النصية الحرة (سولار/بنزين/ديزل) */
const FUEL_EXPENSE_KEYWORDS = ['سولار', 'بنزين', 'ديزل', 'وقود']

export function isFuelExpenseName(nameAr: string): boolean {
  return FUEL_EXPENSE_KEYWORDS.some((k) => nameAr.includes(k))
}

export interface VehicleFuelStat {
  vehicleId: number
  fuelCostMinor: number
  fuelTripCount: number // عدد النقلات التي بها مصروف وقود مسجَّل
  avgFuelPerTripMinor: number
}

/**
 * متوسط تكلفة الوقود لكل نقلة لكل مركبة — مبني على مصاريف «سولار» المسجَّلة
 * فعلاً داخل النقلات (بلا أي حاجة لعداد مسافة أو تكامل GPS/تتبع).
 */
export function vehicleFuelStats(trips: readonly { vehicleId: number | null; expenses: readonly { nameAr: string; amountMinor: number }[] }[]): VehicleFuelStat[] {
  const byVehicle = new Map<number, { fuelCostMinor: number; fuelTripCount: number }>()
  for (const t of trips) {
    if (t.vehicleId == null) continue
    const fuelLines = t.expenses.filter((e) => isFuelExpenseName(e.nameAr))
    if (fuelLines.length === 0) continue
    const row = byVehicle.get(t.vehicleId) ?? { fuelCostMinor: 0, fuelTripCount: 0 }
    row.fuelCostMinor += fuelLines.reduce((s, e) => s + e.amountMinor, 0)
    row.fuelTripCount += 1
    byVehicle.set(t.vehicleId, row)
  }
  return [...byVehicle.entries()].map(([vehicleId, row]) => ({
    vehicleId,
    fuelCostMinor: row.fuelCostMinor,
    fuelTripCount: row.fuelTripCount,
    avgFuelPerTripMinor: row.fuelTripCount > 0 ? Math.round(row.fuelCostMinor / row.fuelTripCount) : 0,
  }))
}

export interface FuelDeviationWarning {
  vehicleId: number
  avgFuelPerTripMinor: number
  fleetAvgMinor: number
  deviationPercent: number
}

/**
 * يرصد مركبات تنحرف تكلفة وقودها لكل نقلة بوضوح عن متوسط الأسطول — إشارة
 * استهلاك غير طبيعي (تسريب/سرقة/سوء استخدام) دون أي عتاد تتبع إضافي.
 * يتجاهل مركبات بأقل من 3 نقلات موقودة تفادياً لإنذارات كاذبة من عيّنة صغيرة.
 */
export function fuelDeviationWarnings(stats: readonly VehicleFuelStat[], thresholdPercent = 50): FuelDeviationWarning[] {
  const eligible = stats.filter((s) => s.fuelTripCount >= 3)
  if (eligible.length < 2) return []
  const fleetAvgMinor = Math.round(eligible.reduce((s, r) => s + r.avgFuelPerTripMinor, 0) / eligible.length)
  if (fleetAvgMinor <= 0) return []
  const out: FuelDeviationWarning[] = []
  for (const s of eligible) {
    const deviationPercent = Math.round(((s.avgFuelPerTripMinor - fleetAvgMinor) / fleetAvgMinor) * 100)
    if (deviationPercent >= thresholdPercent) out.push({ vehicleId: s.vehicleId, avgFuelPerTripMinor: s.avgFuelPerTripMinor, fleetAvgMinor, deviationPercent })
  }
  return out.sort((a, b) => b.deviationPercent - a.deviationPercent)
}

/* ─── مصروف مركبة مبسَّط مرتبط بمركز تكلفة (سد فجوة تقرير النشاط #9 — Immediate #3 + Future #1) ─── */

export type VehicleCostKind = 'fuel' | 'maintenance' | 'parts' | 'tolls' | 'other'

export const VEHICLE_COST_LABELS: Record<VehicleCostKind, string> = {
  fuel: 'وقود',
  maintenance: 'صيانة',
  parts: 'قطع غيار',
  tolls: 'نولون/رسوم طريق',
  other: 'أخرى',
}

/**
 * قيد مصروف نقلة مستقل من قسم «مصاريف النقلات»:
 * - إذا كان داخلياً على الشركة (bearer === 'company'): مدين 5106 مصروفات نقلات
 * - إذا كان محمّلاً على العميل (bearer === 'customer'): مدين 1104 العملاء (يظهر في كشف حسابه وفاتورته)
 * والدائن حسب طريقة الدفع: الخزينة/البنك (cash) أو مصروفات نقلات مستحقة 2113 (credit) أو عهدة موظف 1108 (custody).
 */
export function buildStandaloneTripExpenseEntry(args: {
  amountMinor: Minor
  bearer: TripExpenseBearer
  paymentSource: TripExpensePaymentSource
  treasury?: string
  tripNumber: string
  expenseNameAr: string
}): JournalLine[] {
  const { amountMinor, bearer, paymentSource, treasury = '1101', tripNumber, expenseNameAr } = args
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new Error('قيمة مصروف النقلة يجب أن تكون موجبة')
  const debitAccount = bearer === 'customer' ? '1104' : '5106'
  const debitNote = bearer === 'customer'
    ? `مصروف نقلة محمّل على العميل (${expenseNameAr}) — ${tripNumber}`
    : `مصروف نقلة داخلي (${expenseNameAr}) — ${tripNumber}`
  const creditAccount = paymentSource === 'cash' ? treasury : paymentSource === 'credit' ? '2113' : '1108'
  const creditNote = paymentSource === 'cash'
    ? `سداد نقدي لمصروف نقلة ${tripNumber}`
    : paymentSource === 'credit'
      ? `مصروف نقلة مستحق الدفع لاحقاً — ${tripNumber}`
      : `مصروف نقلة من عهدة موظف — ${tripNumber}`
  const lines: JournalLine[] = [
    { accountCode: debitAccount, debit: amountMinor, credit: 0, note: debitNote },
    { accountCode: creditAccount, debit: 0, credit: amountMinor, note: creditNote },
  ]
  assertBalanced(lines)
  assertBalanced(lines)
  return lines
}

