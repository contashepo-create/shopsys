/**
 * البند 2 — عقد «تكلفة + هامش» (Cost-Plus) — 2026-12-07 (قرار المالك: هامش **لكل فئة**).
 *
 * القاعدة المحاسبية: المستحق التراكمي حتى تاريخ المستخلص = Σ الفئات [التكاليف المؤهلة
 * على المشروع (ح/ 5110 — كل المصادر: يدوي/شهادة باطن/أجور يومية/فاتورة شراء/إذن صرف)
 * حتى تاريخه × (1 + هامش الفئة)]، محدودًا بالسقف التعاقدي الاختياري إن وُجد؛ وقيمة
 * المستخلص الحالي = التراكمي − المستخلصات السابقة الصافية (بعد الإشعارات الدائنة).
 *
 * «المؤهلة»: التكلفة المسجلة بتاريخ ≤ تاريخ المستخلص وغير موسومة «غير قابل للفوترة»
 * (nonBillable — تكلفة على المشروع لا يتحملها العميل: هدر/إعادة عمل/غرامة…). التكلفة
 * غير المؤهلة تبقى تكلفة حقيقية في 5110 وربحية المشروع — تستبعد من الفوترة فقط.
 *
 * IFRS 15 — الاعتراف على مدى الزمن بطريقة التكلفة-إلى-التكلفة: نسبة الإنجاز = التكلفة
 * المؤهلة حتى التاريخ ÷ التكلفة التقديرية الكلية (موازنة الفئات)؛ والإيراد المعترف به
 * حتى التاريخ = نسبة الإنجاز × الإيراد التقديري الكلي (الموازنة × (1 + هامش)) وهو
 * يساوي جبرياً التكلفة المؤهلة × (1 + هامش) — أي أن الفوترة هنا هي الاعتراف، ولا ينتج
 * أصل/التزام عقد من فرق النسبة. إن لم تُدخل موازنة فالنسبة «غير محددة» ولا تُخمَّن.
 *
 * كل الدوال نقية (قراءة) — لا قيد ولا تخزين؛ القيد يبنى في المخزن من الناتج.
 */
import { COST_KIND_LABELS, COST_KINDS, costPlusMarkupMinor, projectCostPlusCeilingMinor, projectCostPlusMargins, type CostKind, type Project } from './contracting.ts'
import type { Minor } from './money.ts'

/** سطر تكلفة المشروع كما يُقرأ هنا — حقول بنيوية لا تستورد نوع المخزن (لا اعتماد دائري). */
export interface CostPlusCostLike {
  id: number
  /** طابع ISO كامل (YYYY-MM-DDTHH:mm…) أو تاريخ يوم — يُقارن بأول 10 خانات. */
  date: string
  kind: CostKind
  /** الصافي قبل الضريبة — ما دخل 5110 (قد يكون سالباً لمرتجع شراء مربوط). */
  amountMinor: number
  nonBillable?: boolean
}

/** مستخلص سابق كما يُقرأ هنا. */
export interface CostPlusExtractLike {
  id: number
  totals: { grossMinor: number }
  /** مرتجع/إشعار دائن على المستخلص — يُخصم من المستهلَص. */
  refundedMinor?: number
}

export interface CostPlusCategoryRow {
  kind: CostKind
  label: string
  /** عدد بنود التكلفة المؤهلة في الفئة */
  costsCount: number
  eligibleMinor: Minor
  marginPercent: number
  markupMinor: Minor
  /** eligible + markup قبل السقف */
  billableMinor: Minor
}

export interface CostPlusBreakdown {
  asOfDate: string
  categories: CostPlusCategoryRow[]
  /** التكاليف المؤهلة حتى التاريخ (كل الفئات) */
  eligibleMinor: Minor
  markupMinor: Minor
  /** التراكمي قبل السقف = eligible + markup */
  billableMinor: Minor
  capMinor: number | null
  /** مقدار ما خفّضه السقف من التراكمي (≥ 0) */
  capAppliedMinor: Minor
  /** التراكمي بعد السقف — أقصى ما يُستحق حتى التاريخ */
  cappedBillableMinor: Minor
  /** المستخلصات السابقة الصافية (بعد الإشعارات الدائنة) */
  priorClaimedMinor: Minor
  /** قيمة هذا المستخلص = cappedBillable − priorClaimed (قد يكون ≤ 0 فيرمي المستدعي) */
  currentMinor: Minor
  /** معرفات بنود التكلفة المؤهلة الداخلة في الحساب — دليل المستخلص وقفل علم «غير قابل للفوترة» */
  costIds: number[]
  /** تكاليف ≤ التاريخ موسومة «غير قابل للفوترة» (مجموعها المطلق للعرض) */
  excludedNonBillableMinor: Minor
  /** تكاليف مؤهلة بتاريخ أحدث من تاريخ المستخلص (للتنبيه لا للحساب) */
  excludedLaterDatedMinor: Minor
}

/** مبلغ التكلفة المؤهل للفوترة: 0 للموسومة «غير قابل للفوترة»، وإلا الصافي كما دخل 5110. */
function costPlusBillableAmount(cost: Pick<CostPlusCostLike, 'amountMinor' | 'nonBillable'>): number {
  return cost.nonBillable === true ? 0 : cost.amountMinor
}

/** تاريخ المستند بأول 10 خانات (YYYY-MM-DD) — السلاسل الفارغة تُعامل كـ'' فتُستبعد. */
function day10(iso: string): string {
  return typeof iso === 'string' ? iso.slice(0, 10) : ''
}

/**
 * احتساب مستخلص التكلفة + هامش — نقية، ترمي عند مدخلات غير آمنة فقط.
 * @param project      المشروع (النوع والهوامش والسقف) — غير cost_plus ⇒ هوامش أصفار وسقف null (لا تخمين).
 * @param costs        بنود تكلفة **هذا** المشروع (المستدعي يفلتر بالمشروع).
 * @param extracts     مستخلصات **هذا** المشروع ما عدا المستخلص الجاري (المستدعي يفلتر).
 * @param asOfDate     تاريخ المستخلص (YYYY-MM-DD): التكاليف الأحدث منه لا تدخل.
 */
export function computeCostPlusBreakdown(args: {
  project: Pick<Project, 'contractType' | 'costPlusMargins' | 'costPlusCeilingMinor'>
  costs: readonly CostPlusCostLike[]
  extracts: readonly CostPlusExtractLike[]
  asOfDate: string
}): CostPlusBreakdown {
  const asOf = day10(args.asOfDate)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error('تاريخ المستخلص غير صالح لاحتساب التكلفة + هامش')
  const margins = projectCostPlusMargins(args.project)
  const cap = projectCostPlusCeilingMinor(args.project)
  const eligibleByKind: Record<CostKind, number> = { materials: 0, labor: 0, equipment: 0, subcontract: 0, other: 0 }
  const countByKind: Record<CostKind, number> = { materials: 0, labor: 0, equipment: 0, subcontract: 0, other: 0 }
  const costIds: number[] = []
  let excludedNonBillable = 0
  let excludedLaterDated = 0
  for (const cost of args.costs) {
    if (!Number.isSafeInteger(cost.amountMinor)) throw new Error(`تكلفة المشروع #${cost.id} بمبلغ غير آمن — راجع البيانات`)
    const day = day10(cost.date)
    if (cost.nonBillable === true) { excludedNonBillable += Math.abs(cost.amountMinor); continue }
    if (!day || day > asOf) { excludedLaterDated += cost.amountMinor; continue }
    const kind: CostKind = (COST_KINDS as readonly string[]).includes(cost.kind) ? cost.kind : 'other'
    eligibleByKind[kind] += costPlusBillableAmount(cost)
    countByKind[kind] += 1
    costIds.push(cost.id)
  }
  const categories: CostPlusCategoryRow[] = COST_KINDS.map((kind) => {
    const eligible = eligibleByKind[kind]
    const markup = costPlusMarkupMinor(eligible, margins[kind])
    return { kind, label: COST_KIND_LABELS[kind].nameAr, costsCount: countByKind[kind], eligibleMinor: eligible, marginPercent: margins[kind], markupMinor: markup, billableMinor: eligible + markup }
  })
  const eligibleMinor = categories.reduce((a, c) => a + c.eligibleMinor, 0)
  const markupMinor = categories.reduce((a, c) => a + c.markupMinor, 0)
  const billableMinor = eligibleMinor + markupMinor
  const capAppliedMinor = cap != null && billableMinor > cap ? billableMinor - cap : 0
  const cappedBillableMinor = billableMinor - capAppliedMinor
  const priorClaimedMinor = args.extracts.reduce((a, e) => {
    const net = e.totals.grossMinor - (e.refundedMinor ?? 0)
    if (!Number.isSafeInteger(net)) throw new Error('مستخلص سابق بقيمة غير آمنة — راجع البيانات')
    return a + net
  }, 0)
  const currentMinor = cappedBillableMinor - priorClaimedMinor
  return {
    asOfDate: asOf, categories, eligibleMinor, markupMinor, billableMinor, capMinor: cap, capAppliedMinor, cappedBillableMinor,
    priorClaimedMinor, currentMinor, costIds, excludedNonBillableMinor: excludedNonBillable, excludedLaterDatedMinor: excludedLaterDated,
  }
}

/**
 * IFRS 15 — نسبة الإنجاز بطريقة التكلفة-إلى-التكلفة لعقد التكلفة + هامش:
 * المؤهلة حتى التاريخ ÷ الموازنة الكلية للفئات ذات الهامش، بشرط موازنة > 0؛ وإلا null
 * (غير محددة — لا تُخمَّن). تُقصّ عند 100٪ (تجاوز الموازنة لا يعني إنجازاً فوق الكل).
 */
export function costPlusProgressPercent(breakdown: Pick<CostPlusBreakdown, 'eligibleMinor' | 'excludedNonBillableMinor'>, budgetMinor: number): number | null {
  if (!Number.isSafeInteger(budgetMinor) || budgetMinor <= 0) return null
  const pct = Math.round((breakdown.eligibleMinor / budgetMinor) * 10000) / 100
  return pct > 100 ? 100 : pct
}

/**
 * IFRS 15 — الإيراد المعترف به حتى التاريخ (تكلفة-إلى-تكلفة): نسبة الإنجاز × الإيراد
 * التقديري الكلي، حيث الإيراد التقديري للفئة = موازنتها × (1 + هامشها). يساوي جبرياً
 * المؤهلة × (1 + الهامش) عندما تكون الموازنة والفئة متطابقتين. null عند غياب الموازنة.
 */
export function costPlusRecognizedRevenueMinor(breakdown: CostPlusBreakdown, budgetByKind: Partial<Record<CostKind, number>>): number | null {
  const estimatedRevenue = breakdown.categories.reduce((a, c) => {
    const budget = budgetByKind[c.kind] ?? 0
    return a + (budget > 0 ? budget + costPlusMarkupMinor(budget, c.marginPercent) : 0)
  }, 0)
  const budgetTotal = Object.values(budgetByKind).reduce((a, b) => a + (b ?? 0), 0)
  const progress = costPlusProgressPercent(breakdown, budgetTotal)
  if (progress === null || estimatedRevenue <= 0) return null
  return Math.round((estimatedRevenue * progress) / 100)
}

/** رسالة السبب حين لا تكاليف مؤهلة جديدة — تُستعمل في المخزن والواجهة حرفياً. */
export function costPlusNothingToBillMessage(breakdown: Pick<CostPlusBreakdown, 'priorClaimedMinor' | 'cappedBillableMinor' | 'capAppliedMinor' | 'excludedNonBillableMinor' | 'excludedLaterDatedMinor'>): string {
  if (breakdown.capAppliedMinor > 0 && breakdown.priorClaimedMinor >= breakdown.cappedBillableMinor) return 'بلغت المستخلصات التراكمية السقف التعاقدي للتكلفة + هامش — لا مستحق جديد دون أمر تغيير للسقف'
  if (breakdown.priorClaimedMinor > 0) return `كل التكاليف المؤهلة حتى التاريخ مستخلصة سابقاً (${breakdown.priorClaimedMinor}) — أضف تكاليف جديدة أو راجع علم «غير قابل للفوترة»${breakdown.excludedLaterDatedMinor > 0 ? ' أو تاريخ المستخلص (تكاليف أحدث منه مستبعدة)' : ''}`
  return `لا تكاليف مؤهلة للفوترة حتى تاريخ المستخلص — سجّل تكاليف على المشروع${breakdown.excludedNonBillableMinor > 0 ? ` (${breakdown.excludedNonBillableMinor} موسومة «غير قابل للفوترة»)` : ''}${breakdown.excludedLaterDatedMinor > 0 ? ' أو قدم تاريخ المستخلص (تكاليف أحدث منه مستبعدة)' : ''}`
}
