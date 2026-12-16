/**
 * مرتجعات المبيعات — ShopSys (بداية المرحلة 3)
 * ─────────────────────────────────────────────
 * المرتجع دائماً مربوط بفاتورة أصلية: يُسترد بنفس أسعار وخصومات
 * البيع الأصلي، ولا يمكن إرجاع كمية أكثر مما بيع (تراكمياً عبر
 * كل المرتجعات السابقة على نفس الفاتورة).
 * القيد العاكس: دائن خزينة/عملاء، مدين مرتجعات مبيعات + ض.ق.م،
 * والبضاعة تعود للمخزون بتكلفتها (مدين مخزون / دائن تكلفة مبيعات).
 */
import { computeTotals, type CartLine, type CartTotals, type PaymentMethod } from './pos.ts'
import type { JournalLine } from './ledger.ts'
import { assertBalanced } from './ledger.ts'

/** الكميات المتبقية القابلة للإرجاع لكل صنف (الأصل − مجموع المرتجعات السابقة) */
export function remainingReturnable(
  saleLines: CartLine[],
  priorReturnLines: CartLine[],
): Map<number, number> {
  const map = new Map<number, number>()
  for (const l of saleLines) map.set(l.itemId, (map.get(l.itemId) ?? 0) + l.qty)
  for (const r of priorReturnLines) {
    map.set(r.itemId, Math.round(((map.get(r.itemId) ?? 0) - r.qty) * 1000) / 1000)
  }
  return map
}

/**
 * بناء سطور المرتجع من الفاتورة الأصلية بكميات مطلوبة لكل صنف.
 * تُستهلك الكميات من سطور الأصل بالترتيب محافظةً على سعر وخصم كل سطر.
 * يرمي خطأ لو طُلبت كمية أكبر من المتبقي القابل للإرجاع.
 */
export function buildReturnLines(
  saleLines: CartLine[],
  priorReturnLines: CartLine[],
  qtyByItem: Map<number, number>,
): ReturnLine[] {
  const remaining = remainingByLine(saleLines, priorReturnLines)
  const out: ReturnLine[] = []
  for (const [itemId, wanted] of qtyByItem) {
    if (wanted <= 0) continue
    const canReturn = saleLines.reduce((sum, line, i) => sum + (line.itemId === itemId ? Math.max(0, remaining[i]) : 0), 0)
    if (wanted > canReturn + 1e-9) {
      const name = saleLines.find((l) => l.itemId === itemId)?.nameAr ?? `#${itemId}`
      throw new RangeError(`«${name}»: المطلوب إرجاع ${wanted} والمتبقي القابل للإرجاع ${canReturn}`)
    }
    let left = wanted
    for (let i = 0; i < saleLines.length && left > 1e-9; i++) {
      const l = saleLines[i]
      if (l.itemId !== itemId || remaining[i] <= 0) continue
      const take = Math.min(left, remaining[i])
      out.push({
        ...l,
        serials: undefined,
        qty: Math.round(take * 1000) / 1000,
        saleLineIndex: i,
        /* المسار القديم لا يعرف التجزئة: حصة الفرق التراكمي بدل كامل التكلفة/الملصق.
           `remaining[i]` هنا **قبل** خصم هذه الكمية (يُخصم بعد الإدراج)، فالمُرجَع
           سابقاً = كمية الأصل − المتبقي. (كان يُطرح `take` أيضاً فيُحسب المُرجَع
           سابقاً ناقصاً بمقدار هذه الدفعة — صحيح مصادفةً عندما تنقسم القيمة على 3.) */
        ...(l.costTotalMinor != null ? { costTotalMinor: returnLineCostMinor(l, Math.round((l.qty - remaining[i]) * 1000) / 1000, take) } : {}),
        ...(l.lineTotalOverrideMinor != null ? { lineTotalOverrideMinor: returnLineOverrideMinor(l, Math.round((l.qty - remaining[i]) * 1000) / 1000, take) } : {}),
      })
      remaining[i] = Math.round((remaining[i] - take) * 1000) / 1000
      left = Math.round((left - take) * 1000) / 1000
    }
  }
  if (!out.length) throw new RangeError('لا كميات للإرجاع')
  return out
}

/**
 * استنتاج إعدادات الضريبة من إجماليات الفاتورة الأصلية —
 * فيُحسب المرتجع بنفس المعاملة الضريبية وقت البيع حتى لو تغيرت الإعدادات لاحقاً.
 */
export function deriveTaxConfig(totals: CartTotals, lines: readonly CartLine[] = []): { taxPercent: number; taxInclusive: boolean } {
  // For legacy mixed-rate invoices, use the preserved standard line rate as
  // the fallback rate; explicit per-line overrides/exemptions remain on lines.
  const explicitRates = lines.flatMap((line) => line.vatPercentOverride != null && line.vatPercentOverride > 0 ? [line.vatPercentOverride] : [])
  const taxPercent = explicitRates.length
    ? Math.max(...explicitRates)
    : totals.taxMinor > 0 && totals.taxBaseMinor > 0
      ? Math.round((totals.taxMinor / totals.taxBaseMinor) * 10000) / 100
      : 0
  return { taxPercent, taxInclusive: totals.totalMinor === totals.netMinor }
}

/**
 * توزيع بواقي تقريب فاتورة v2 بين مرتجعاتها: إجمالي الجزء المردود حتى الآن
 * مطروحاً منه الإجمالي المثبت سابقاً. لا تُعاد كتابة مرتجع سابق. يجب أن تبقى
 * فروق مكونات كل مرتجع غير سالبة؛ الحالات الملتبسة تُحجب بدلاً من التخمين.
 */
export function cumulativeSaleReturnTotals(
  saleLines: readonly CartLine[], invoiceDiscountPercent: number, taxPercent: number, taxInclusive: boolean,
  priorReturns: readonly { lines: readonly ReturnLine[]; totals: CartTotals }[], currentLines: readonly ReturnLine[],
): CartTotals {
  const keys = ['grossMinor', 'discountMinor', 'netMinor', 'taxBaseMinor', 'taxMinor', 'totalMinor'] as const
  const quantities = new Map<number, number>()
  const costs = new Map<number, number>()
  // سطر لا يعود للمخزون (طبق يُجهَّز عند الطلب): تكلفته صفر في التجميع التراكمي أيضاً،
  // وإلا حُجب المرتجع بأن «تكلفة المرتجع المجزأ غير مثبت».
  const nonRestockable = new Set<number>()
  let previous: CartTotals = { grossMinor: 0, discountMinor: 0, netMinor: 0, taxBaseMinor: 0, taxMinor: 0, totalMinor: 0, cogsMinor: 0 }
  const increment = (lines: readonly ReturnLine[]): CartTotals => {
    if (!lines.length) throw new Error('سطور المرتجع غير مثبتة — يلزم المراجعة')
    for (const line of lines) {
      const index = line.saleLineIndex
      const original = index == null ? undefined : saleLines[index]
      if (!Number.isSafeInteger(index) || !original || !Number.isFinite(line.qty) || line.qty <= 0 || line.itemId !== original.itemId || line.unitPriceMinor !== original.unitPriceMinor || line.discountPercent !== original.discountPercent || (line.unitFactor ?? 1) !== (original.unitFactor ?? 1) || (line.vatPercentOverride ?? null) !== (original.vatPercentOverride ?? null) || (line.vatExemptPerUnitMinor ?? 0) !== (original.vatExemptPerUnitMinor ?? 0)) throw new Error('سطر المرتجع أو أصله غير مثبت — يلزم المراجعة')
      if (!Number.isSafeInteger(line.unitCostMinor) || line.unitCostMinor < 0 || (costs.has(index!) && costs.get(index!) !== line.unitCostMinor)) throw new Error('تكلفة سطر المرتجع غير مثبتة — يلزم المراجعة')
      costs.set(index!, line.unitCostMinor)
      if (line.nonRestockable) nonRestockable.add(index!)
      const qty = Math.round(((quantities.get(index!) ?? 0) + line.qty) * 1000) / 1000
      if (qty > original.qty + 1e-9) throw new Error('كمية المرتجع تتجاوز الأصل')
      quantities.set(index!, qty)
    }
    const aggregated = [...quantities.entries()].sort(([a], [b]) => a - b).map(([index, qty]) => {
      const original = saleLines[index]
      return {
        ...original,
        qty,
        unitCostMinor: costs.get(index)!,
        ...(original.costTotalMinor != null
          ? { costTotalMinor: nonRestockable.has(index) ? 0 : Math.round((original.costTotalMinor * qty) / original.qty) }
          : {}),
      }
    })
    const cumulative = computeTotals(aggregated, invoiceDiscountPercent, taxPercent, taxInclusive, 2)
    const standalone = computeTotals([...lines], invoiceDiscountPercent, taxPercent, taxInclusive, 2)
    const diff = { ...standalone }
    if (cumulative.cogsMinor - previous.cogsMinor !== standalone.cogsMinor) throw new Error('تقريب تكلفة المرتجع المجزأ غير مثبت — يلزم تسوية مستقلة')
    for (const key of keys) {
      const amount = cumulative[key] - previous[key]
      if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('توزيع بواقي المرتجع غير مثبت — يلزم المراجعة')
      diff[key] = amount
    }
    if (diff.taxBaseMinor + diff.taxMinor !== diff.totalMinor || (!taxInclusive && diff.netMinor !== diff.taxBaseMinor) || (taxInclusive && diff.netMinor !== diff.totalMinor)) throw new Error('توزيع ضريبة المرتجع غير متوافق — يلزم المراجعة')
    previous = cumulative
    return diff
  }
  for (const prior of priorReturns) {
    const expected = increment(prior.lines)
    if (!prior.totals || keys.some(key => prior.totals[key] !== expected[key]) || prior.totals.cogsMinor !== expected.cogsMinor) throw new Error('إجمالي مرتجع سابق غير مطابق — يلزم المراجعة')
  }
  return increment(currentLines)
}

/**
 * تقسيم الرد الهجين لفاتورة الدفع المجزأ (إصلاح R1):
 * قيمة المرتجع تُوزَّع بين تخفيض ذمم العميل (1104) ورد النقدية —
 * فلا نرد نقداً أكثر مما استلمناه فعلاً، ولا نخفض ديناً أكثر من المتبقي المفتوح.
 *
 * - refund='credit': الأولوية لتخفيض الدين المفتوح، والفائض (جزء دفعه العميل) يُرد نقداً.
 * - refund='cash': الأولوية للرد النقدي بسقف المُحصَّل فعلاً، والباقي يخفض الدين.
 * الفاتورة النقدية الكاملة أو الآجلة الكاملة حالتان خاصتان تعطيان السلوك القديم نفسه.
 *
 * openCreditMinor = المتبقي الآجل المفتوح على الفاتورة (الجزء الآجل − مرتجعات آجلة سابقة − تحصيلات مخصصة لها)
 * receivedMinor  = المُحصَّل فعلاً القابل للرد نقداً (المدفوع وقت البيع + التحصيلات المخصصة − ردود نقدية سابقة)
 */
/**
 * G2: «إيداع في حساب العميل» (Store Credit — نمط QuickBooks/Zoho «Retain as credit»):
 * كامل قيمة المرتجع تُقيَّد دائنة على 1104 بلا سقف المفتوح — لو تجاوزت دينه
 * انقلب رصيده دائناً (له عندنا) ويُخصم من فواتيره القادمة. لا نقدية تخرج إطلاقاً.
 */
export type RefundMode = PaymentMethod | 'store_credit' | 'custom'

/**
 * حرية رد القيمة الكاملة (طلب المالك — نمط QuickBooks «Credit Memo vs Refund Receipt»):
 * قيمة المرتجع تُوزَّع يدوياً على أربع وجهات بأي مزيج، بشرط أن يساوي مجموعها القيمة:
 * - cashMinor: نقدية تخرج فعلاً (بسقف المُحصَّل فعلاً — لا نرد ما لم نستلمه)
 * - creditMinor: تخفيض دين الفاتورة المفتوح (بسقف المتبقي غير المدفوع)
 * - storeCreditMinor: إيداع رصيداً دائناً في حساب العميل (بلا سقف — يُخصم من مشترياته القادمة)
 * - waivedMinor: تنازل العميل عن الرد (مرتجع بلا رد!) — يُقيَّد إيرادات أخرى 4110
 *   (العميل أعاد البضاعة ولم يطلب شيئاً: البيع يُعكس والمبلغ المتنازل عنه مكسب محقق)
 */
export interface RefundAllocation {
  cashMinor: number
  creditMinor: number
  storeCreditMinor: number
  waivedMinor: number
}

/**
 * تحقق التوزيع الحر — يعيد قائمة أخطاء عربية (فارغة = سليم):
 * كل جزء عدد صحيح ≥ 0، المجموع = قيمة المرتجع بالضبط،
 * النقدي ≤ المُحصَّل فعلاً، تخفيض الذمم ≤ الدين المفتوح،
 * والذمم/الرصيد يتطلبان عميلاً مسجلاً (لا حساب لعميل نقدي).
 */
export function validateRefundAllocation(
  totalMinor: number,
  alloc: RefundAllocation,
  openCreditMinor: number,
  receivedMinor: number,
  hasCustomer: boolean,
): string[] {
  const errors: string[] = []
  const parts: [string, number][] = [
    ['النقدي', alloc.cashMinor], ['خصم الذمم', alloc.creditMinor],
    ['رصيد العميل', alloc.storeCreditMinor], ['التنازل', alloc.waivedMinor],
  ]
  for (const [name, v] of parts) {
    if (!Number.isInteger(v) || v < 0) errors.push(`${name}: يجب أن يكون مبلغاً صحيحاً ≥ 0`)
  }
  if (errors.length) return errors
  const sum = alloc.cashMinor + alloc.creditMinor + alloc.storeCreditMinor + alloc.waivedMinor
  if (sum !== totalMinor) errors.push(`مجموع التوزيع (${sum}) لا يساوي قيمة المرتجع (${totalMinor})`)
  if (alloc.cashMinor > Math.max(0, receivedMinor)) {
    errors.push(`الرد النقدي (${alloc.cashMinor}) يتجاوز المُحصَّل فعلاً من الفاتورة (${Math.max(0, receivedMinor)})`)
  }
  if (alloc.creditMinor > Math.max(0, openCreditMinor)) {
    errors.push(`خصم الذمم (${alloc.creditMinor}) يتجاوز دين الفاتورة المفتوح (${Math.max(0, openCreditMinor)}) — استخدم «رصيد العميل» للفائض`)
  }
  if (!hasCustomer && (alloc.creditMinor > 0 || alloc.storeCreditMinor > 0)) {
    errors.push('فاتورة عميل نقدي — لا حساب يُخصم منه أو يُودَع فيه: وزِّع على النقدي والتنازل فقط')
  }
  return errors
}

/* ─── ترقية المرتجع للنمط العالمي (Shopify POS / Lightspeed / ERPNext) ─── */

/**
 * حالة البضاعة المرتجعة — تحدد المسار المحاسبي لجانب التكلفة:
 * - resellable: تعود للمخزون القابل للبيع (مدين 1103 / دائن 5101)
 * - damaged: تالفة لا تصلح للبيع — تُعاد التكلفة من COGS إلى الهالك
 *   (مدين 5111 / دائن 5101) ولا يلمس رصيد المخزون إطلاقاً.
 *   فالعميل استرد ماله، والخسارة تظهر في بند الهالك لا في تكلفة المبيعات.
 */
export type ReturnCondition = 'resellable' | 'damaged'

/** أكواد أسباب الإرجاع الموحدة (نمط POS العالمي — تقارير «لماذا يرجعون؟») */
export const RETURN_REASONS: { id: string; nameAr: string; defaultCondition: ReturnCondition }[] = [
  { id: 'defective', nameAr: 'عيب مصنعي / تالف', defaultCondition: 'damaged' },
  { id: 'wrong_item', nameAr: 'صنف خاطئ / غير مطابق للطلب', defaultCondition: 'resellable' },
  { id: 'changed_mind', nameAr: 'العميل غيّر رأيه', defaultCondition: 'resellable' },
  { id: 'expired', nameAr: 'منتهي الصلاحية', defaultCondition: 'damaged' },
  { id: 'wrong_size', nameAr: 'مقاس/لون غير مناسب', defaultCondition: 'resellable' },
  { id: 'late_delivery', nameAr: 'تأخر التسليم', defaultCondition: 'resellable' },
  { id: 'price_dispute', nameAr: 'خلاف على السعر', defaultCondition: 'resellable' },
  { id: 'other', nameAr: 'سبب آخر…', defaultCondition: 'resellable' },
]

export function returnReasonName(id: string): string {
  return RETURN_REASONS.find((r) => r.id === id)?.nameAr ?? id
}

/** سطر مرتجع مطوّر: يذكر سطر الفاتورة الأصلي الذي استُهلك منه + حالة البضاعة */
export type ReturnLine = CartLine & {
  /** فهرس السطر في فاتورة البيع الأصلية — undefined = سجل قديم (قبل الترقية) */
  saleLineIndex?: number
  /** صُحح السيريال المختار صراحة في مسار المرتجع الجديد. */
  serialSelectionRecorded?: boolean
  /** الدفعات المستلمة فعلياً وكمياتها بالوحدة الأساسية. */
  expiryBatchAllocations?: { batchId: number; qty: number }[]
  /** حالة البضاعة — undefined = سجل قديم (عوملت resellable) */
  condition?: ReturnCondition
  /**
   * سطر لا يمكن إعادته للمخزون مهما كانت حالته (طبق «يُجهَّز عند الطلب» أو خدمة):
   * تكلفته لا تدخل 1103 بل تُحمَّل على الهالك 5111 — الخامات استُهلكت فعلاً.
   */
  nonRestockable?: boolean
}

/** طلب إرجاع سطر محدد بعينه من الفاتورة (النمط العالمي — لا تجميع بالصنف) */
export interface ReturnLineSpec {
  lineIndex: number
  qty: number
  condition: ReturnCondition
  /** وحدات السيريال العائدة فعلياً لهذا السطر. */
  serials?: string[]
  /** دفعات البيع التي استلمها المستخدم فعلياً، بالوحدة الأساسية. */
  batchAllocations?: { batchId: number; qty: number }[]
  /** مخزن استقبال المرتجع السليم؛ غيابه يعني مخزن سطر البيع الأصلي */
  warehouseId?: number | null
}

/**
 * المتبقي القابل للإرجاع لكل «سطر» من الفاتورة (لا لكل صنف):
 * المرتجعات القديمة بلا saleLineIndex تُستهلك من سطور نفس الصنف بالترتيب
 * (نفس خوارزمية buildReturnLines القديمة — فلا انحراف عن السجلات القائمة).
 */
export function remainingByLine(saleLines: CartLine[], priorReturnLines: ReturnLine[]): number[] {
  const rem = saleLines.map((l) => l.qty)
  for (const r of priorReturnLines) {
    if (r.saleLineIndex !== undefined && saleLines[r.saleLineIndex]?.itemId === r.itemId) {
      rem[r.saleLineIndex] = Math.round((rem[r.saleLineIndex] - r.qty) * 1000) / 1000
      continue
    }
    // سجل قديم: استهلاك من سطور نفس الصنف بالترتيب
    let left = r.qty
    for (let i = 0; i < saleLines.length && left > 1e-9; i++) {
      if (saleLines[i].itemId !== r.itemId || rem[i] <= 0) continue
      const take = Math.min(left, rem[i])
      rem[i] = Math.round((rem[i] - take) * 1000) / 1000
      left = Math.round((left - take) * 1000) / 1000
    }
  }
  return rem
}

/**
 * بناء سطور المرتجع من مواصفات «سطر بسطر» (المرحلة 2 من معالج المرتجع):
 * كل سطر يحمل سعره وخصمه الأصليين + حالته (سليم/تالف) + مرجع سطره الأصلي.
 * يرمي خطأ عند تجاوز المتبقي القابل للإرجاع لذلك السطر تحديداً.
 */
export function buildReturnLinesPerLine(
  saleLines: CartLine[],
  priorReturnLines: ReturnLine[],
  specs: ReturnLineSpec[],
): ReturnLine[] {
  const rem = remainingByLine(saleLines, priorReturnLines)
  const out: ReturnLine[] = []
  const seen = new Set<number>()
  for (const spec of specs) {
    if (spec.qty <= 0) continue
    const src = saleLines[spec.lineIndex]
    if (!src) throw new RangeError(`سطر غير موجود في الفاتورة (#${spec.lineIndex + 1})`)
    const srcName = src.nameAr || `صنف #${src.itemId}` // سجلات قديمة بلا اسم — لا «undefined» في رسالة عربية
    if (seen.has(spec.lineIndex)) throw new RangeError(`السطر «${srcName}» مكرر في طلب الإرجاع`)
    seen.add(spec.lineIndex)
    const can = rem[spec.lineIndex]
    if (spec.qty > can + 1e-9) {
      throw new RangeError(`«${srcName}» (سطر ${spec.lineIndex + 1}): المطلوب إرجاع ${spec.qty} والمتبقي القابل للإرجاع ${can}`)
    }
    out.push({
      ...src,
      /* سطر بسعر ملصق ثابت: حصة الفرق التراكمي (لا ضرب مستقل) فلا يضيع قرش
         عند تعدد المرتجعات الجزئية، والمرتجع الكامل يعيد إجمالي الملصق بالضبط. */
      ...(src.lineTotalOverrideMinor != null
        ? { lineTotalOverrideMinor: returnLineOverrideMinor(src, Math.round((src.qty - (rem[spec.lineIndex] ?? src.qty)) * 1000) / 1000, spec.qty) }
        : {}),
      /* تكلفة الجزء المُرجَع من سطر تكلفته مثبَّتة: فرق الحصة التراكمية، فيبقى
         قيد 5101/1103 مطابقاً للقيمة الراجعة للمخزون بالقرش عند أي تجزئة. */
      ...(src.costTotalMinor != null
        ? { costTotalMinor: returnLineCostMinor(src, Math.round((src.qty - (rem[spec.lineIndex] ?? src.qty)) * 1000) / 1000, spec.qty) }
        : {}),
      serials: spec.serials?.map(serial => serial.trim().toUpperCase()),
      ...(spec.batchAllocations !== undefined ? { expiryBatchAllocations: spec.batchAllocations.map(a => ({ ...a })) } : {}),
      qty: Math.round(spec.qty * 1000) / 1000,
      saleLineIndex: spec.lineIndex,
      condition: spec.condition,
      // يسمح باستقبال المرتجع في مخزن مختلف، مع إبقاء مخزن الأصل افتراضياً.
      warehouseId: spec.warehouseId ?? src.warehouseId ?? null,
    })
  }
  if (!out.length) throw new RangeError('لا كميات للإرجاع')
  return out
}

/**
 * حصة سعر السطر من سطر بسعر ملصق ثابت (lineTotalOverrideMinor).
 *
 * `lineTotalOverrideMinor` إجمالي **السطر** لا سعر وحدته (ملصق ميزان/عرض «3 بـ10»)،
 * فإرجاع جزء منه يحتاج حصته النسبية. الحساب **فرق تراكمي** لا ضرب مستقل لكل مرتجع:
 * ثلاثة مرتجعات بجزء واحد من سطر إجماليه 10.00 تعطي 3.33+3.33+3.34 = 10.00 بالقرش،
 * بينما الضرب المستقل يعطي 3.33×3 = 9.99 — قرش يضيع في كل دورة إرجاع.
 */
export function returnLineOverrideMinor(original: CartLine, priorQty: number, qty: number): number | undefined {
  const base = original.lineTotalOverrideMinor
  if (base == null) return undefined
  if (!Number.isFinite(original.qty) || original.qty <= 0) return Math.round(base * qty)
  const share = (q: number): number => Math.round((base * q) / original.qty)
  return share(priorQty + qty) - share(priorQty)
}

/**
 * حصة تكلفة سطر مُرجَع من سطر بيع تكلفته مثبَّتة (costTotalMinor).
 * تُحسب كفرق تراكمي: حصة(المرجَع سابقاً + الحالي) − حصة(المرجَع سابقاً)،
 * فتبقى فروق المرتجعات المجزأة قابلة للجمع بلا قرش ضائع ولا مكرر.
 * السطر القديم بلا تكلفة مثبتة يعود لتقريب (كمية × متوسط).
 */
export function returnLineCostMinor(original: CartLine, priorQty: number, qty: number): number {
  const base = original.costTotalMinor
  if (base == null || !Number.isFinite(original.qty) || original.qty <= 0) return Math.round(qty * original.unitCostMinor)
  const share = (q: number): number => Math.round((base * q) / original.qty)
  return share(priorQty + qty) - share(priorQty)
}

/**
 * تكلفة ما لا يعود للمخزون من سطور المرتجع (تُحمَّل على الهالك 5111):
 * السطر التالف + السطر غير القابل للإعادة (طبق يُجهَّز عند الطلب/خدمة).
 * السطر غير القابل للإعادة كان يُcredited على 1103 بلا أي بضاعة تعود،
 * فينتفخ رصيد المخزون الدفتري بلا مقابل (اكتُشف بمزعزع المطاعم).
 */
export function damagedCostOf(lines: ReturnLine[]): number {
  return lines
    .filter((l) => l.condition === 'damaged' || l.nonRestockable === true)
    .reduce((a, l) => a + (l.costTotalMinor ?? Math.round(l.qty * l.unitCostMinor)), 0)
}

export function splitRefund(
  refundValueMinor: number,
  refund: RefundMode,
  openCreditMinor: number,
  receivedMinor: number,
): { cashMinor: number; creditMinor: number } {
  if (!Number.isInteger(refundValueMinor) || refundValueMinor <= 0) throw new RangeError('قيمة المرتجع يجب أن تكون موجبة')
  if (refund === 'custom') throw new RangeError('التوزيع الحر يتطلب allocation صريحاً — لا تقسيم تلقائياً')
  const openCredit = Math.max(0, openCreditMinor)
  const received = Math.max(0, receivedMinor)
  if (refund === 'store_credit') {
    // كل القيمة رصيداً للعميل — لا نقدية تخرج ولا سقف (الرصيد الدائن مقصود)
    return { creditMinor: refundValueMinor, cashMinor: 0 }
  }
  if (refund === 'credit') {
    const credit = Math.min(refundValueMinor, openCredit)
    return { creditMinor: credit, cashMinor: refundValueMinor - credit }
  }
  const cash = Math.min(refundValueMinor, received)
  return { cashMinor: cash, creditMinor: refundValueMinor - cash }
}

/**
 * تحويل نمط رد تقليدي إلى توزيع كامل (RefundAllocation) —
 * فيتوحد مسار القيد على buildReturnEntry بالتوزيع الرباعي دائماً:
 * - cash/credit: نفس منطق splitRefund الهجين (بلا رصيد ولا تنازل)
 * - store_credit: كل القيمة رصيداً في حساب العميل (storeCreditMinor)
 */
export function allocationOf(
  refundValueMinor: number,
  refund: RefundMode,
  openCreditMinor: number,
  receivedMinor: number,
): RefundAllocation {
  if (refund === 'custom') throw new RangeError('التوزيع الحر يتطلب allocation صريحاً')
  if (refund === 'store_credit') {
    return { cashMinor: 0, creditMinor: 0, storeCreditMinor: refundValueMinor, waivedMinor: 0 }
  }
  const s = splitRefund(refundValueMinor, refund, openCreditMinor, receivedMinor)
  return { cashMinor: s.cashMinor, creditMinor: s.creditMinor, storeCreditMinor: 0, waivedMinor: 0 }
}

/** رصيد العميل في مرتجع البيع، بما في ذلك سجلات الرصيد القديمة بلا تقسيم. */
export function returnCreditRefundMinor(r: { refund: RefundMode; totals: { totalMinor: number }; creditRefundMinor?: number; storeCreditRefundMinor?: number }): number {
  const total = Math.max(0, r.totals.totalMinor)
  return Math.min(total, Math.max(0, r.creditRefundMinor ?? r.storeCreditRefundMinor ?? (r.refund === 'credit' || r.refund === 'store_credit' ? total : 0)))
}

/** النقدية الخارجة فعلاً من مرتجع (للورديات/الطباعة) — التوافق الخلفي: سجلات قديمة بلا تقسيم */
export function returnCashRefundMinor(r: { refund: RefundMode; totals: { totalMinor: number }; cashRefundMinor?: number }): number {
  return r.cashRefundMinor ?? (r.refund === 'cash' ? r.totals.totalMinor : 0)
}

/**
 * القيد العاكس للمرتجع (القرار 9):
 *   مدين: مرتجعات المبيعات (4102) بالأساس الضريبي
 *   مدين: ض.ق.م المستحقة (2102) — تخفيض الالتزام
 *   دائن: الخزينة (1101) و/أو العملاء (1104) بالمبلغ المسترد (رد هجين للدفع المجزأ)
 *   مدين: المخزون (1103) / دائن: تكلفة المبيعات (5101) — عودة البضاعة بتكلفتها
 */
export function buildReturnEntry(
  totals: CartTotals,
  refund: RefundMode,
  treasury = '1101',
  split?: { cashMinor: number; creditMinor: number },
  /**
   * تكلفة الجزء التالف من البضاعة المرتجعة (حالة damaged):
   * لا يعود للمخزون — مدين «هالك وتوالف 5111» بدلاً من «مخزون 1103».
   * كلا الجزأين يخفضان تكلفة المبيعات 5101 (البيع انعكس بالكامل).
   */
  damagedCostMinor = 0,
): JournalLine[] {
  // بلا تقسيم صريح: السلوك القديم — كل القيمة على طرف واحد حسب نوع الرد
  const cashMinor = split ? split.cashMinor : refund === 'cash' ? totals.totalMinor : 0
  const creditMinor = split ? split.creditMinor : refund === 'cash' ? 0 : totals.totalMinor
  if (cashMinor < 0 || creditMinor < 0) throw new RangeError('تقسيم الرد لا يحتمل قيماً سالبة')
  if (cashMinor + creditMinor !== totals.totalMinor) throw new RangeError('تقسيم الرد لا يساوي قيمة المرتجع')
  return buildReturnEntryAlloc(
    totals,
    { cashMinor, creditMinor, storeCreditMinor: 0, waivedMinor: 0 },
    treasury,
    damagedCostMinor,
  )
}

/**
 * القيد العاكس للمرتجع بالتوزيع الرباعي الحر (طلب المالك — رد القيمة اختياري بحرية كاملة):
 *   مدين: مرتجعات المبيعات (4102) بالأساس الضريبي
 *   مدين: ض.ق.م المستحقة (2102) — تخفيض الالتزام
 *   دائن: الخزينة (نقدي) و/أو العملاء 1104 (خصم ذمم + رصيد دائن) و/أو
 *         إيرادات أخرى 4110 (تنازل العميل عن الرد — «مرتجع بلا رد»)
 *   مدين: المخزون (1103) بالسليم / الهالك (5111) بالتالف — دائن تكلفة المبيعات (5101)
 */
export function buildReturnEntryAlloc(
  totals: CartTotals,
  alloc: RefundAllocation,
  treasury = '1101',
  damagedCostMinor = 0,
): JournalLine[] {
  const { cashMinor, creditMinor, storeCreditMinor, waivedMinor } = alloc
  for (const v of [cashMinor, creditMinor, storeCreditMinor, waivedMinor]) {
    if (!Number.isInteger(v) || v < 0) throw new RangeError('توزيع الرد لا يحتمل قيماً سالبة أو كسوراً')
  }
  if (cashMinor + creditMinor + storeCreditMinor + waivedMinor !== totals.totalMinor) {
    throw new RangeError('مجموع توزيع الرد لا يساوي قيمة المرتجع')
  }
  const lines: JournalLine[] = [
    { accountCode: '4102', debit: totals.taxBaseMinor, credit: 0, note: 'مرتجعات مبيعات' },
  ]
  // الرد النقدي يخرج من الخزينة التي استلمت البيع أصلاً (توحيد مصدر النقدية)
  if (cashMinor > 0) lines.push({ accountCode: treasury, debit: 0, credit: cashMinor, note: 'رد نقدية' })
  if (creditMinor > 0) lines.push({ accountCode: '1104', debit: 0, credit: creditMinor, note: 'تخفيض ذمم عملاء' })
  // الرصيد الدائن أيضاً على 1104 — يظهر «له عندنا» ويُخصم من فواتيره القادمة
  if (storeCreditMinor > 0) lines.push({ accountCode: '1104', debit: 0, credit: storeCreditMinor, note: 'إيداع رصيداً في حساب العميل' })
  // التنازل: العميل أعاد البضاعة ولم يطلب رداً — المبلغ مكسب محقق (إيرادات أخرى)
  if (waivedMinor > 0) lines.push({ accountCode: '4110', debit: 0, credit: waivedMinor, note: 'تنازل العميل عن الرد' })
  if (totals.taxMinor > 0) {
    lines.push({ accountCode: '2102', debit: totals.taxMinor, credit: 0, note: 'تخفيض ض.ق.م' })
  }
  if (!Number.isInteger(damagedCostMinor) || damagedCostMinor < 0) throw new RangeError('تكلفة التالف لا تكون سالبة')
  if (damagedCostMinor > totals.cogsMinor) throw new RangeError('تكلفة التالف تتجاوز تكلفة المرتجع')
  if (totals.cogsMinor > 0) {
    const backToStock = totals.cogsMinor - damagedCostMinor
    if (backToStock > 0) lines.push({ accountCode: '1103', debit: backToStock, credit: 0, note: 'عودة بضاعة للمخزون' })
    // التالف: خسارة محققة في بند الهالك — لا يدخل المخزون ولا يبقى في COGS
    if (damagedCostMinor > 0) lines.push({ accountCode: '5111', debit: damagedCostMinor, credit: 0, note: 'مرتجع تالف — هالك وتوالف' })
    lines.push({ accountCode: '5101', debit: 0, credit: totals.cogsMinor, note: 'تخفيض تكلفة مبيعات' })
  }
  assertBalanced(lines)
  return lines
}

/* ─── إشعار دائن تلقائي للمرتجع «بلا رد» (قرار المالك 2026-12-16 — يغلق D-2) ─── */
export interface SaleReturnCreditNote {
  /** CN-YYMMDD-XXXXXC — مشتق من مرجع المرتجع، ثابت لكل مرتجع بلا عدّاد منفصل */
  number: string
  /** تاريخ الإصدار = تاريخ المرتجع (يُصدر معه في الحركة نفسها) */
  issuedAt: string
  originalInvoiceNumber: string
  originalInvoiceDate: string
  /** قيمة البضاعة المعادة كاملة (أساس + ضريبة) — الإشعار يغطي المرتجع كله */
  totalMinor: number
  /** ضريبة المخرجات المخفَّضة بالإشعار */
  taxMinor: number
  /** ما رُدّ للعميل فعلاً (نقدي + ذمم + رصيد دائن) = الإجمالي − المتنازَل عنه */
  refundedMinor: number
  /** ما تنازل عنه العميل («بدون مقابل») — سبب إصدار الإشعار */
  waivedRefundMinor: number
}

/** رقم الإشعار الدائن من مرجع المرتجع: SRT-YYMMDD-XXXXXC ⇒ CN-YYMMDD-XXXXXC */
export function saleReturnCreditNoteNumber(returnRefCode: string): string {
  const ref = returnRefCode.trim()
  return ref.startsWith('SRT-') ? `CN-${ref.slice(4)}` : `CN-${ref}`
}

/**
 * متى تنازل العميل عن ردّ كل أو بعض قيمة المرتجع («مرتجع بلا رد») يُصدر الإشعار الدائن **تلقائيًا**:
 * هو المستند الضريبي الذي يجيز تخفيض ضريبة المخرجات عن البضاعة المعادة التي لم يُرد مقابلها.
 * ─ لا قيد إضافي ولا حركة مخزون إضافية: القيد قيد المرتجع نفسه (يعكس الأساس والضريبة ويعيد البضاعة مرة واحدة)،
 *   والإشعار مستند ضريبي يُعدِّل الفاتورة الأصلية ولا يكرر شيئًا. يعيد null للمرتجع المردود كاملًا (مستند المرتجع الحالي يكفي).
 */
export function saleReturnCreditNote(
  ret: { refCode: string; date: string; totals: { totalMinor: number; taxMinor: number }; waivedRefundMinor?: number },
  original: { invoiceNumber: string; date: string },
): SaleReturnCreditNote | null {
  const waived = ret.waivedRefundMinor ?? 0
  if (waived === 0) return null
  if (!Number.isSafeInteger(waived) || waived < 0 || waived > ret.totals.totalMinor) throw new RangeError('قيمة التنازل عن الرد غير صالحة')
  return {
    number: saleReturnCreditNoteNumber(ret.refCode),
    issuedAt: ret.date,
    originalInvoiceNumber: original.invoiceNumber,
    originalInvoiceDate: original.date,
    totalMinor: ret.totals.totalMinor,
    taxMinor: ret.totals.taxMinor,
    refundedMinor: ret.totals.totalMinor - waived,
    waivedRefundMinor: waived,
  }
}
