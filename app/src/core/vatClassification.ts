/**
 * تصنيف مصادر القيود في بنود تقرير الضريبة (البند 5 — الفجوتان 2 و3 في مراجعة المشاريع والسعودية):
 * - كان `vatReport` يصنّف الضريبة بمجموعتين ضيقتين (مدخلات: شراء/مرتجعه/تكلفة مشروع/تسوية مصروف) وسندات
 *   (تسوية)، وكل مصدر آخر يسقط افتراضياً في «المخرجات» بصافي (دائن − مدين). فسقطت ضريبة مدخلات فاتورة
 *   شراء السيارات (2102 مديناً) والمصروفات الداخلية لفاتورة البيع «مخرجاتٍ سالبة» بدل «مدخلات» — الصافي
 *   صحيح وبندا الإقرار مشوهان.
 * - الآن التصنيف **صريح وحاصر** لكل `SourceType` (`Record<SourceType, VatBox>` يرفض الترجمة أي نوع جديد بلا
 *   تصنيف)، والتقرير يعرض صفوف المصادر التي تكوّن كل بند لتُطابق مع الدفتر.
 * - `mixed` (فاتورة البيع): دائن 2102 مخرجات، ومدين 2102 ضريبة مدخلات المصروفات الداخلية؛ والقيد العاكس
 *   يُقلب بعدد حلقات العكس حتى يبقى الأثر متناظراً مع أصله.
 * هذا تصنيف محاسبي للعرض قابل للمراجعة وليس إقراراً ضريبياً؛ تحديد الأهلية وتواريخ الاستحقاق مسؤولية المنشأة.
 */
import type { SourceType } from './ledger.ts'

export type VatBox = 'output' | 'input' | 'settlement' | 'directional' | 'mixed'

export const VAT_BOX_LABELS: Record<VatBox, string> = {
  output: 'مخرجات',
  input: 'مدخلات',
  settlement: 'تسوية (سداد/استرداد)',
  directional: 'اتجاهي (يدوي/بلا مصدر)',
  mixed: 'مخرجات + مدخلات مصروفات داخلية',
}

/**
 * بند كل مصدر في تقرير الضريبة. المصادر التي لا تُرحّل 2102 اليوم صُنّفت بجانبها الاقتصادي (إيراد/تكلفة)
 * حتى يبقى الجدول حاصراً؛ أي مصدر جديد يجب أن يُصنّف هنا صراحةً قبل أن يُرحّل.
 */
export const VAT_SOURCE_BOXES: Record<SourceType, VatBox> = {
  sale: 'mixed',
  sale_return: 'output',
  purchase: 'input',
  purchase_return: 'input',
  purchase_expense_cancel: 'input',
  purchase_expense_reversal: 'input',
  wallet_service: 'output',
  receipt_voucher: 'settlement',
  payment_voucher: 'settlement',
  adjustment: 'directional',
  payroll: 'input',
  rental_contract: 'output',
  logistics_trip: 'output',
  maintenance_ticket: 'output',
  trade_in: 'output',
  lab_order: 'output',
  lab_commission: 'input',
  lab_commission_payout: 'input',
  clinic_visit: 'output',
  project_extract: 'output',
  project_cost: 'input',
  retention_release: 'output',
  sub_certificate: 'input',
  sub_payment: 'input',
  bond_issue: 'input',
  bond_settle: 'input',
  client_advance: 'output',
  client_advance_refund: 'output',
  daily_wages: 'input',
  production: 'input',
  processing: 'input',
  scrap_purchase: 'input',
  scrap_sale: 'output',
  equipment_cost: 'input',
  vehicle_cost: 'input',
  consignment_sale: 'output',
  consignment_payout: 'input',
  driver_settlement: 'input',
  sub_advance: 'input',
  material_issue: 'input',
  client_payment: 'output',
  wastage: 'input',
  internal_use: 'input',
  insured_sale: 'output',
  insured_sale_return: 'output',
  claim_settlement: 'output',
  claim_refund_payment: 'output',
  car_purchase: 'input',
  car_sale: 'output',
  cheque_receive: 'output',
  cheque_collect: 'output',
  cheque_bounce: 'input',
  cheque_issue: 'input',
  cheque_clear: 'output',
  cheque_cancel: 'input',
  lease: 'output',
  lease_collection: 'output',
  owner_payout: 'directional',
  lease_end: 'output',
  unit_maintenance: 'input',
  property_acquisition: 'input',
  property_sale: 'output',
  staff_commission: 'input',
  staff_commission_payout: 'input',
  staff_commission_cancel: 'input',
  party_offset: 'directional',
  fx_conversion: 'directional',
  opening: 'directional',
  manual: 'directional',
  year_closing: 'settlement',
  asset_purchase: 'input',
  asset_payment: 'input',
  asset_disposal: 'output',
  depreciation: 'input',
  external_commission: 'input',
  laundry: 'output',
  reversal: 'directional',
  // 1.0.83 (د4): حركات IFRS 15/9 لا تُرحّل 2102 قطعًا — تصنيف اتجاهي محايد يبقي الجدول حاصرًا
  ecl_adjustment: 'directional',
  bad_debt_writeoff: 'directional',
  onerous_estimate: 'directional',
  contract_cost: 'directional',
  contract_cost_amortization: 'directional',
  contract_cost_writeoff: 'directional',
}

export const VAT_SOURCE_LABELS: Record<SourceType, string> = {
  sale: 'فاتورة بيع',
  sale_return: 'مرتجع مبيعات',
  purchase: 'فاتورة شراء',
  purchase_return: 'مرتجع شراء',
  purchase_expense_cancel: 'إلغاء استحقاق مصروف شراء',
  purchase_expense_reversal: 'تسوية مصروف شراء',
  wallet_service: 'خدمة محفظة',
  receipt_voucher: 'سند قبض',
  payment_voucher: 'سند صرف',
  adjustment: 'تسوية (جرد/انحراف وردية)',
  payroll: 'رواتب',
  rental_contract: 'عقد إيجار معدات',
  logistics_trip: 'نقلة',
  maintenance_ticket: 'أمر صيانة',
  trade_in: 'مقايضة (تريد-إن)',
  lab_order: 'طلب تحاليل',
  lab_commission: 'عمولة مُحيل',
  lab_commission_payout: 'صرف عمولة مُحيل',
  clinic_visit: 'زيارة عيادة',
  project_extract: 'مستخلص مشروع (وإشعاراته الدائنة)',
  project_cost: 'تكلفة مشروع',
  retention_release: 'إفراج محتجز',
  sub_certificate: 'شهادة مقاول باطن',
  sub_payment: 'صرف مقاول باطن',
  bond_issue: 'إصدار ضمان',
  bond_settle: 'تسوية ضمان',
  client_advance: 'دفعة مقدمة من عميل',
  client_advance_refund: 'رد دفعة مقدمة',
  daily_wages: 'أجور يومية',
  production: 'أمر إنتاج',
  processing: 'أمر تصنيع/تجهيز',
  scrap_purchase: 'شراء خردة',
  scrap_sale: 'بيع خردة',
  equipment_cost: 'تكلفة معدات',
  vehicle_cost: 'تكلفة مركبة',
  consignment_sale: 'بيع بالأمانة',
  consignment_payout: 'صرف مالك أمانة',
  driver_settlement: 'تسوية سائق',
  sub_advance: 'دفعة مقدمة لمقاول باطن',
  material_issue: 'صرف مواد',
  client_payment: 'تحصيل من عميل',
  wastage: 'هالك',
  internal_use: 'استهلاك داخلي',
  insured_sale: 'بيع مؤمَّن',
  insured_sale_return: 'مرتجع بيع مؤمَّن',
  claim_settlement: 'تسوية مطالبة تأمين',
  claim_refund_payment: 'رد مطالبة تأمين',
  car_purchase: 'شراء/تجهيز سيارة',
  car_sale: 'بيع سيارة',
  cheque_receive: 'قبول شيك وارد',
  cheque_collect: 'تحصيل شيك وارد',
  cheque_bounce: 'ارتداد شيك صادر',
  cheque_issue: 'إصدار شيك صادر',
  cheque_clear: 'صرف شيك صادر',
  cheque_cancel: 'إلغاء شيك',
  lease: 'عقد إيجار عقار',
  lease_collection: 'تحصيل إيجار عقار',
  owner_payout: 'مسحوبات مالك',
  lease_end: 'إنهاء إيجار عقار',
  unit_maintenance: 'صيانة وحدة عقارية',
  property_acquisition: 'اقتناء عقار',
  property_sale: 'بيع عقار',
  staff_commission: 'عمولة موظف',
  staff_commission_payout: 'صرف عمولة موظف',
  staff_commission_cancel: 'إلغاء عمولة موظف',
  party_offset: 'مقاصة أطراف',
  fx_conversion: 'تحويل عملات',
  opening: 'قيد افتتاحي',
  manual: 'قيد يدوي',
  year_closing: 'إقفال سنة مالية',
  asset_purchase: 'اقتناء أصل',
  asset_payment: 'سداد أصل',
  asset_disposal: 'استبعاد أصل',
  depreciation: 'إهلاك',
  external_commission: 'عمولة لدى الغير',
  laundry: 'مغسلة',
  reversal: 'قيد عاكس',
  // 1.0.83 (د4)
  ecl_adjustment: 'تعديل المخصص الائتماني',
  bad_debt_writeoff: 'تخفيض دين معدوم',
  onerous_estimate: 'تقدير عقد ضعيف',
  contract_cost: 'رأسمالة تكلفة عقد',
  contract_cost_amortization: 'طفو تكلفة عقد',
  contract_cost_writeoff: 'إعدام تكلفة عقد',
}

/** القيود البلا مصدر (بيانات خارجية) تُعامل كاليدوية اتجاهياً وتظهر بصف مستقل للمراجعة. */
export const VAT_UNSOURCED_LABEL = 'قيد بلا مصدر (بيانات خارجية)'

export function vatBoxOf(sourceType: string | undefined): VatBox {
  if (sourceType == null) return 'directional'
  return (VAT_SOURCE_BOXES as Record<string, VatBox | undefined>)[sourceType] ?? 'directional'
}

export function vatSourceLabel(sourceType: string | undefined): string {
  if (sourceType == null) return VAT_UNSOURCED_LABEL
  return (VAT_SOURCE_LABELS as Record<string, string | undefined>)[sourceType] ?? sourceType
}

export interface VatSides { debit: number; credit: number }

/** أقل ما يحتاجه حل القيود العاكسة من القيد — بنيوي، لا يستورد من طبقة البيانات. */
export interface VatReversalLike { id: number; sourceType?: string; reversesEntryId?: number | null }

/** عدد حلقات العكس حتى الأصل الاقتصادي (يُستعمل لقلب أثر القيد العاكس للمصدر المختلط). */
export function reversalHopsOf<T extends VatReversalLike>(entry: T, byId: ReadonlyMap<number, T>): number {
  let hops = 0
  let current: T | undefined = entry
  const seen = new Set<number>()
  while (current && current.sourceType === 'reversal' && current.reversesEntryId != null && !seen.has(current.id)) {
    seen.add(current.id)
    current = byId.get(current.reversesEntryId)
    if (current) hops++
  }
  return hops
}

/**
 * سند صرف مصروف عهدة يحمل ضريبة مدخلات أقرّها المستخدم (`custodyInputVatMinor > 0` على القيد الأصلي): ضريبته
 * مدخلاتٌ لا تسوية — يُحل عبر سلسلة العكس إلى القيد الأصلي نفسه، فلا يختلف التعريف بين التقرير ومراجعة الأدلة.
 */
export function isCustodyInputVatOrigin<T extends VatReversalLike>(root: T | undefined): boolean {
  const anyRoot = root as (T & { sourceCollection?: string | null; custodyInputVatMinor?: number | null }) | undefined
  return !!anyRoot && anyRoot.sourceType === 'payment_voucher' && anyRoot.sourceCollection === 'custodyTxs' && Number.isSafeInteger(anyRoot.custodyInputVatMinor) && (anyRoot.custodyInputVatMinor ?? 0) > 0
}

/**
 * يوزع طرفي 2102 لقيد واحد على البنود. `reversalHops` = عدد حلقات العكس حتى الأصل الاقتصادي؛
 * يُستعمل مع `mixed` فقط حتى ينعكس أثر القيد العاكس متناظراً مع أصله.
 */
export function classifyVatSides(box: VatBox, sides: VatSides, reversalHops = 0): { output: number; input: number; settled: number } {
  const { debit, credit } = sides
  const result = { output: 0, input: 0, settled: 0 }
  switch (box) {
    case 'input': result.input = debit - credit; break
    case 'output': result.output = credit - debit; break
    case 'settlement': result.settled = debit - credit; break
    case 'directional': result.output = credit; result.input = debit; break
    case 'mixed':
      if (reversalHops % 2 === 0) { result.output = credit; result.input = debit }
      else { result.output = -debit; result.input = -credit }
      break
  }
  return result
}
