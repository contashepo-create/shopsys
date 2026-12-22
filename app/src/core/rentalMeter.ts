/**
 * ترقية تأجير المعدات الثقيلة (القرار 25):
 * عقود زمنية ساعي/يومي/شهري + عدّاد ساعات (Hour Meter) + وردانيات مشغلين
 * + صيانة وقائية كل N ساعة تشغيل.
 * نواة خالصة: كل الحسابات هنا، والواجهة تعرض فقط.
 */
import type { Minor } from './money.ts'
import { assertBalanced, type JournalLine } from './ledger.ts'

export type RateType = 'hourly' | 'daily' | 'monthly'

export const RATE_TYPE_LABELS: Record<RateType, { nameAr: string; unitAr: string }> = {
  hourly: { nameAr: 'ساعي (بعدّاد الساعات)', unitAr: 'ساعة' },
  daily: { nameAr: 'يومي', unitAr: 'يوم' },
  monthly: { nameAr: 'شهري', unitAr: 'شهر' },
}

/* ─── عدّاد الساعات ─── */

/** قراءة عدّاد صحيحة: رقم غير سالب بدقة عُشر ساعة كحد أقصى */
export function isValidMeterReading(r: number): boolean {
  return Number.isFinite(r) && r >= 0 && r <= 10_000_000 && Math.round(r * 10) === r * 10
}

/**
 * ساعات التشغيل الفعلية بين قراءتين — يرمي لو النهاية قبل البداية
 * (العدّاد لا يرجع للخلف أبداً — خط دفاع ضد أخطاء الإدخال)
 */
export function usageHours(startReading: number, endReading: number): number {
  if (!isValidMeterReading(startReading) || !isValidMeterReading(endReading)) {
    throw new Error('قراءة العدّاد رقم غير سالب بدقة عُشر ساعة')
  }
  if (endReading < startReading) {
    throw new Error(`قراءة النهاية (${endReading}) أقل من البداية (${startReading}) — العدّاد لا يرجع للخلف`)
  }
  return Math.round((endReading - startReading) * 10) / 10
}

/* ─── تسوية العقد الزمني ─── */

export interface UsageBillingInput {
  rateType: RateType
  rateMinor: Minor // سعر الوحدة (ساعة/يوم/شهر)
  bookedUnits: number // المحجوز والمحصَّل عند الفتح
  /** ساعي: قراءتا العدّاد */
  startReading?: number
  endReading?: number
  /** يومي/شهري: تاريخا البداية والنهاية الفعلية YYYY-MM-DD */
  startDate?: string
  endDate?: string
}

export interface UsageBilling {
  actualUnits: number // الاستخدام الفعلي (ساعات/أيام/أشهر)
  bookedUnits: number
  extraUnits: number // ما تجاوز المحجوز (0 لو أقل أو مساوٍ)
  extraMinor: Minor // قيمة التجاوز المستحقة عند الإقفال
}

/** أيام بين تاريخين (النهاية محسوبة — يوم واحد على الأقل) */
export function daysBetweenDates(startDate: string, endDate: string): number {
  const s = Date.parse(startDate)
  const e = Date.parse(endDate)
  if (!Number.isFinite(s) || !Number.isFinite(e)) throw new Error('تاريخ غير صحيح — الصيغة YYYY-MM-DD')
  if (e < s) throw new Error('تاريخ النهاية قبل البداية')
  return Math.max(1, Math.ceil((e - s) / 86_400_000))
}

/**
 * تسوية الإقفال: الاستخدام الفعلي مقابل المحجوز.
 * - ساعي: من فرق قراءتي العدّاد (كسور الساعة تُحاسب لأعلى لأقرب ساعة)
 * - يومي: أيام فعلية بين التاريخين
 * - شهري: كل 30 يوماً مبدوءة = شهر (31 يوماً ⇒ شهران)
 * التجاوز يُحاسَب؛ الاستخدام الأقل لا يُرد (عقد حجز — نفس عرف السوق)
 */
export function computeUsageBilling(input: UsageBillingInput): UsageBilling {
  if (!Number.isInteger(input.bookedUnits) || input.bookedUnits < 1) throw new Error('الوحدات المحجوزة عدد صحيح موجب')
  if (!Number.isInteger(input.rateMinor) || input.rateMinor <= 0) throw new Error('سعر الوحدة يجب أن يكون موجباً')
  let actual: number
  if (input.rateType === 'hourly') {
    if (input.startReading == null || input.endReading == null) throw new Error('العقد الساعي يتطلب قراءتي العدّاد')
    actual = Math.ceil(usageHours(input.startReading, input.endReading))
  } else {
    if (!input.startDate || !input.endDate) throw new Error('العقد الزمني يتطلب تاريخي البداية والنهاية')
    const days = daysBetweenDates(input.startDate, input.endDate)
    actual = input.rateType === 'daily' ? days : Math.max(1, Math.ceil(days / 30))
  }
  const extraUnits = Math.max(0, actual - input.bookedUnits)
  return {
    actualUnits: actual,
    bookedUnits: input.bookedUnits,
    extraUnits,
    extraMinor: extraUnits * input.rateMinor,
  }
}

/**
 * قيد تجاوز الاستخدام عند الإقفال (يُبنى فقط لو extra > 0):
 *   من ح/ خزينة 1101 أو عملاء 1104 (بطريقة سداد العقد)
 *     إلى ح/ 4104 إيراد إيجار معدات + 2102 ض.ق.م
 */
export function buildExtraUsageEntry(
  extraMinor: Minor,
  vatPercent: number,
  payment: 'cash' | 'credit' | 'mixed',
  label: string,
  treasury = '1101',
): JournalLine[] {
  if (!Number.isInteger(extraMinor) || extraMinor <= 0) throw new Error('قيمة التجاوز يجب أن تكون موجبة')
  const vat = Math.round((extraMinor * vatPercent) / 100)
  const lines: JournalLine[] = [
    { accountCode: payment === 'cash' ? treasury : '1104', debit: extraMinor + vat, credit: 0, note: `تجاوز استخدام ${label}` },
    { accountCode: '4104', debit: 0, credit: extraMinor, note: 'إيراد تجاوز ساعات/مدة' },
  ]
  if (vat > 0) lines.push({ accountCode: '2102', debit: 0, credit: vat, note: 'ض.ق.م' })
  assertBalanced(lines)
  return lines
}

/* ─── بطاقة تقرير المعدة الشاملة (وحدة تقارير المعدات — طلب المالك) ─── */

/**
 * تقرير واحد لكل معدة عبر كامل تاريخها: ربحية equipmentProfitability
 * (إيراد الإيجار + التجاوز − مصاريف التشغيل، وساعات العدّاد الموثقة
 * ووردانيات المشغلين، وربح الساعة) + عدد العقود والنشطة منها والوحدات
 * المحجوزة والتأمينات المحتجزة القائمة (النشطة فقط — المقفلة صُفّيت،
 * بنفس منطق تقرير الإيجارات rentalReport).
 */
export interface EquipmentReportCard {
  revenueMinor: number
  costsMinor: number
  profitMinor: number
  hours: number
  profitPerHourMinor: number | null
  contractsCount: number
  activeContracts: number
  rentedUnits: number // Σ الوحدات المحجوزة (يوم/ساعة عدّاد محجوزة/شهر)
  depositsHeldMinor: number
}

export function equipmentReportCard(args: {
  contracts: readonly {
    days: number
    status: 'active' | 'closed'
    extraMinor: number
    rateType?: 'hourly' | 'daily' | 'monthly'
    startReading?: number | null
    endReading?: number | null
    totals: { rentMinor: number; depositMinor: number }
  }[]
  costs: readonly { amountMinor: number }[]
  /** ساعات وردانيات المشغلين على هذه المعدة (موثقة بقراءات صالحة عند الإدخال) */
  shiftHours: number
}): EquipmentReportCard {
  const rentMinor = args.contracts.reduce((a, c) => a + c.totals.rentMinor, 0)
  const extraMinor = args.contracts.reduce((a, c) => a + c.extraMinor, 0)
  const costsMinor = args.costs.reduce((a, c) => a + c.amountMinor, 0)
  // ساعات العدّاد الموثقة: العقود الساعية المقفلة فقط (قراءتا تسليم وإرجاع)
  let contractHours = 0
  for (const c of args.contracts) {
    if (c.rateType === 'hourly' && c.startReading != null && c.endReading != null) {
      contractHours += usageHours(c.startReading, c.endReading)
    }
  }
  const base = equipmentProfitability({ rentMinor, extraMinor, costsMinor, contractHours, shiftHours: args.shiftHours })
  return {
    ...base,
    contractsCount: args.contracts.length,
    activeContracts: args.contracts.filter((c) => c.status === 'active').length,
    rentedUnits: args.contracts.reduce((a, c) => a + c.days, 0),
    depositsHeldMinor: args.contracts.filter((c) => c.status === 'active').reduce((a, c) => a + c.totals.depositMinor, 0),
  }
}

/* ─── الوردانيات (ورديات المشغلين) ─── */

export interface OperatorShift {
  id: number
  equipmentId: number
  operatorName: string
  date: string // YYYY-MM-DD
  startReading: number
  endReading: number
  notes: string
}

export function validateOperatorShift(s: Omit<OperatorShift, 'id'>): string[] {
  const errors: string[] = []
  if (!s.operatorName.trim()) errors.push('اسم المشغل مطلوب')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.date)) errors.push('التاريخ بصيغة YYYY-MM-DD')
  try {
    usageHours(s.startReading, s.endReading)
  } catch (e) {
    errors.push((e as Error).message)
  }
  return errors
}

/** ساعات وردية واحدة */
export function shiftHours(s: Pick<OperatorShift, 'startReading' | 'endReading'>): number {
  return usageHours(s.startReading, s.endReading)
}

/** ملخص وردانيات معدة: إجمالي الساعات ولكل مشغل */
export function shiftsSummary(shifts: readonly OperatorShift[], equipmentId: number): {
  totalHours: number
  byOperator: { operatorName: string; hours: number; shiftCount: number }[]
} {
  const mine = shifts.filter((s) => s.equipmentId === equipmentId)
  const byOp = new Map<string, { hours: number; count: number }>()
  let total = 0
  for (const s of mine) {
    const h = shiftHours(s)
    total = Math.round((total + h) * 10) / 10
    const cur = byOp.get(s.operatorName) ?? { hours: 0, count: 0 }
    byOp.set(s.operatorName, { hours: Math.round((cur.hours + h) * 10) / 10, count: cur.count + 1 })
  }
  return {
    totalHours: total,
    byOperator: [...byOp.entries()]
      .map(([operatorName, v]) => ({ operatorName, hours: v.hours, shiftCount: v.count }))
      .sort((a, b) => b.hours - a.hours),
  }
}

/* ─── الصيانة الوقائية (كل N ساعة تشغيل) ─── */

export interface ServiceStatus {
  dueAtReading: number // القراءة التي تستحق عندها الخدمة القادمة
  remainingHours: number // المتبقي (سالب = متأخرة)
  overdue: boolean
  /** نسبة استهلاك الفترة 0..1 (للشريط) — تتجاوز 1 عند التأخر ثم تُشبع */
  progress: number
}

/**
 * حالة الصيانة الوقائية: آخر خدمة عند قراءة معينة + فترة كل N ساعة.
 * everyHours = 0 يعني لا خطة صيانة (يعيد null).
 */
export function serviceStatus(
  lastServiceReading: number,
  everyHours: number,
  currentReading: number,
): ServiceStatus | null {
  if (everyHours <= 0) return null
  if (!isValidMeterReading(lastServiceReading) || !isValidMeterReading(currentReading)) {
    throw new Error('قراءات العدّاد أرقام غير سالبة')
  }
  const dueAt = Math.round((lastServiceReading + everyHours) * 10) / 10
  const remaining = Math.round((dueAt - currentReading) * 10) / 10
  const used = currentReading - lastServiceReading
  return {
    dueAtReading: dueAt,
    remainingHours: remaining,
    overdue: remaining < 0,
    progress: Math.min(1, Math.max(0, used / everyHours)),
  }
}


/**
 * حالة المعدة الظاهرة (سد فجوة تقرير النشاط #8 — Immediate #3): بدل الاستنتاج
 * الضمني السابق (مجرد عدّ العقود)، شارة صريحة مُشتقة تلقائياً من أحداث
 * فتح/إقفال العقد (عقد نشط ⇒ مؤجَّرة) ومن حالة الصيانة الوقائية الموجودة
 * فعلاً (serviceStatus): صيانة متأخرة ولا عقد نشط ⇒ ينبغي سحبها للصيانة قبل
 * تأجيرها مجدداً. لا حقل مخزَّن يمكن أن يَختل تزامنه — دالة خالصة محسوبة.
 */
export type EquipmentStatus = 'rented' | 'under_maintenance' | 'available'

export const EQUIPMENT_STATUS_LABELS: Record<EquipmentStatus, string> = {
  rented: 'مؤجَّرة الآن',
  under_maintenance: 'صيانة متأخرة',
  available: 'متاحة',
}

export function equipmentStatus(args: { hasActiveContract: boolean; service: ServiceStatus | null }): EquipmentStatus {
  if (args.hasActiveContract) return 'rented'
  if (args.service?.overdue) return 'under_maintenance'
  return 'available'
}

/* ─── سجل الامتثال البسيط للمعدة (سد فجوة تقرير النشاط #8 — Future #3) ─── */

export interface EquipmentComplianceWarning {
  equipmentId: number
  equipmentName: string
  kind: 'insurance' | 'inspection'
  dueDate: string // YYYY-MM-DD
  daysLeft: number // سالب = منتهي فعلاً
}

/**
 * تنبيهات تأمين/فحص دوري على وشك الانتهاء أو منتهية بالفعل — نفس نمط
 * الصيانة الوقائية في serviceStatus أعلاه، بلا أي تكامل GPS/RFID حقيقي.
 */
export function equipmentComplianceWarnings(
  equipment: readonly { id: number; nameAr: string; insuranceExpiryDate?: string | null; nextInspectionDate?: string | null }[],
  todayIso: string,
  warnDays = 30,
): EquipmentComplianceWarning[] {
  const today = todayIso.slice(0, 10)
  const todayMs = Date.parse(`${today}T00:00:00Z`)
  const out: EquipmentComplianceWarning[] = []
  for (const e of equipment) {
    for (const [kind, date] of [['insurance', e.insuranceExpiryDate], ['inspection', e.nextInspectionDate]] as const) {
      if (!date) continue
      const daysLeft = Math.round((Date.parse(`${date}T00:00:00Z`) - todayMs) / 86_400_000)
      if (daysLeft <= warnDays) out.push({ equipmentId: e.id, equipmentName: e.nameAr, kind, dueDate: date, daysLeft })
    }
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft)
}

/* ─── الذمم المفتوحة على المعدات — من كشف العميل القانوني نفسه ─── */

/**
 * الذمم المفتوحة لكل معدة = مستندات العميل المفتوحة (كشف الأطراف: `openPartyDocuments`) التي تخصّ المعدة،
 * بعد المسوَّد منها: عقد الإيجار `rental:` وتجاوز استخدامه `rentalextra:` وفواتيره الدورية `rentinv:`
 * والمصروف المحمّل على المستأجر `eqcost:`. مصدر واحد يطابق الدفتر 1104 — كانت صفحة تقارير المعدات
 * تحسبها بصيغة مستقلة تُسقط تجاوز الاستخدام وتطرح المرتجع **النقدي** من الذمة (وهو رُدّ من الخزينة لا
 * يُطفئ ذمة؛ وعلى الحساب يظهر رصيداً دائناً في الكشف بتوزيعه الخاص)، فأظهرت 292,500 حيث الكشف والدفتر 580,000.
 */
export function equipmentOpenReceivables(
  openDocs: readonly { docKey: string; dueMinor: number; settledMinor: number }[],
  contracts: readonly { id: number; equipmentId: number | null }[],
  invoices: readonly { id: number; equipmentId: number | null }[],
  costs: readonly { id: number; equipmentId: number }[],
): Map<number, number> {
  const equipmentOfDoc = new Map<string, number>()
  for (const c of contracts) {
    if (c.equipmentId == null) continue
    equipmentOfDoc.set(`rental:${c.id}`, c.equipmentId)
    equipmentOfDoc.set(`rentalextra:${c.id}`, c.equipmentId)
  }
  for (const inv of invoices) if (inv.equipmentId != null) equipmentOfDoc.set(`rentinv:${inv.id}`, inv.equipmentId)
  for (const cost of costs) equipmentOfDoc.set(`eqcost:${cost.id}`, cost.equipmentId)
  const out = new Map<number, number>()
  for (const doc of openDocs) {
    const equipmentId = equipmentOfDoc.get(doc.docKey)
    const open = doc.dueMinor - doc.settledMinor
    if (equipmentId == null || !Number.isSafeInteger(open) || open <= 0) continue
    out.set(equipmentId, (out.get(equipmentId) ?? 0) + open)
  }
  return out
}

/* ─── تكاليف تشغيل المعدة وربحيتها (سد فجوة Point of Rental/HCSS) ─── */

export type EquipmentCostKind = 'fuel' | 'maintenance' | 'repair' | 'operator' | 'other'

export const EQUIPMENT_COST_LABELS: Record<EquipmentCostKind, string> = {
  fuel: 'وقود',
  maintenance: 'صيانة دورية',
  repair: 'إصلاح عطل',
  operator: 'أجر مشغّل',
  other: 'أخرى',
}

/**
 * ربحية معدة: الإيراد من عقودها − تكاليف تشغيلها، والساعات الموثقة
 * (عقود ساعية بقراءات + وردانيات مشغلين) لاشتقاق ربح الساعة.
 */
export function equipmentProfitability(args: {
  rentMinor: number
  extraMinor: number
  costsMinor: number
  contractHours: number
  shiftHours: number
}): { revenueMinor: number; costsMinor: number; profitMinor: number; hours: number; profitPerHourMinor: number | null } {
  const revenue = args.rentMinor + args.extraMinor
  const profit = revenue - args.costsMinor
  const hours = Math.round((args.contractHours + args.shiftHours) * 10) / 10
  return {
    revenueMinor: revenue,
    costsMinor: args.costsMinor,
    profitMinor: profit,
    hours,
    profitPerHourMinor: hours > 0 ? Math.round(profit / hours) : null,
  }
}
