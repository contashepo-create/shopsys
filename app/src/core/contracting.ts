/**
 * وحدة محاسبة المقاولات (القرار 27) — نواة خالصة
 * ──────────────────────────────────────────────
 * المشروع هو وحدة العمل: عقد بقيمة إجمالية + نسبة محتجز ضمان أعمال،
 * الإيراد يُعترف به بالمستخلصات (فوترة مرحلية)، والتكاليف تُسجل على
 * المشروع ببنود (مواد/عمالة/معدات/مقاول باطن/أخرى)، وربحية كل مشروع
 * = مستخلصاته − تكاليفه. المحتجز يُفرج عنه بعد التسليم بقيد مستقل.
 *
 * القيود على المحرك الموحد:
 * - مستخلص: 1101|1104 (الصافي) + 1105 (المحتجز) ← 4107 + 2102
 * - تكلفة: 5110 ← 1101 (نقدي) | 2101 (آجل على مورد/مقاول باطن)
 * - إفراج محتجز: 1101 ← 1105
 */
import { addCalendarMonths, calendarDateIso } from './time.ts'
import { isValidExpiryDate } from './batches.ts'
import { addMinor, exactNonNegativePercent, roundNonNegativeRatio, splitExactInclusiveTax, type Minor } from './money.ts'
import { assertBalanced, type JournalLine } from './ledger.ts'
import { creditedProjectRetention } from './projectExtractNet.ts'
import { FinancialDataReviewError } from './financialDataReview.ts'
import type { CustomerContactEvent } from './customerProfile.ts'

export type ProjectStatus = 'active' | 'completed'
/** حالة التنفيذ مستقلة عن الإقفال المالي وتحصيل المحتجز. */
export type ProjectOperationalStatus = 'running' | 'on_hold' | 'cancelled' | 'finished'

export interface LegacyCustomerReviewEvidence { description: string; amountMinor: Minor }

export interface LegacyCustomerReviewDocument {
  docKey: string
  docLabel: string
  beforeRemainingMinor: Minor | null
  afterRemainingMinor: Minor | null
  beforeSettledMinor: Minor | null
  afterSettledMinor: Minor | null
  beforeSources: { description: string; amountMinor: Minor }[]
  afterSources: { description: string; amountMinor: Minor }[]
}

export interface Project {
  id: number
  code: string // PRJ-0001
  nameAr: string
  clientName: string
  /** المستخلصات تُنسب لكشف هذا العميل؛ null يعني أن المشروع بلا ربط. */
  clientId: number | null
  /** لقطات بيانات التواصل عند إنشاء الربط أو تغييره؛ لا تُستنتج للمشاريع القديمة. */
  customerContactHistory?: CustomerContactEvent[]
  /** مراجعة صريحة لربط ذمة تاريخية يتيمة؛ لا تُنشئ قيداً ولا تحصيلاً. */
  legacyCustomerResolution?: { customerId: number; previousCustomerId?: number | null; dueMinor: Minor; extractIds: number[]; at: string; by: string; reason: string; balanceBeforeMinor?: Minor; balanceAfterMinor?: Minor; documents?: LegacyCustomerReviewDocument[]; evidence?: LegacyCustomerReviewEvidence[] }
  contractValueMinor: Minor // قيمة العقد (استرشادية للتقدم)
  retentionPercent: number // نسبة محتجز ضمان الأعمال من كل مستخلص
  startDate: string // YYYY-MM-DD
  status: ProjectStatus
  /** غياب الحقل في المشروع القديم يعني جاري؛ لا يغير الحالة المالية. */
  operationalStatus?: ProjectOperationalStatus
  operationalStatusHistory?: { from: ProjectOperationalStatus; to: ProjectOperationalStatus; reason: string; at: string; by: string }[]
  /** وقت إقفال النظام الفعلي عند تحصيل المحتجز؛ قد لا يوجد في المشاريع القديمة. */
  completedAt?: string
  /** 1.0.81 (د3): التسوية الختامية المعتمدة التي أقفلت المشروع — أو أُثبّتت بعد إقفاله بتحصيل المحتجز. */
  finalSettlementId?: number | null
  notes: string
  /* بيانات تشغيلية موسعة (أمر التعديل: نماذج احترافية) — كلها اختيارية */
  contractNumber?: string // رقم العقد الرسمي مع الجهة
  location?: string // موقع التنفيذ
  expectedEndDate?: string // تاريخ التسليم المتوقع
  managerEmployeeId?: number | null // مدير المشروع من سجل الموظفين
  engineerName?: string // المهندس المسؤول كما أُدخل عند إنشاء المشروع
  tags?: string[] // وسوم حرة للتصنيف والفلترة
  /** أقسام جدول الكميات للعرض والتنظيم، لا تمثل بنوداً مالية. */
  boqSections?: { id: string; nameAr: string }[]
  /**
   * تاريخ التسليم الفعلي للمشروع (سد فجوة تقرير النشاط #11 — لا تتبع لفترة
   * الضمان/الصيانة بعد التسليم). يختلف عن expectedEndDate (المتوقع قبل التنفيذ).
   */
  actualHandoverDate?: string | null
  /** مدة فترة الضمان/الصيانة بالشهور بعد التسليم — بعدها يستحق الإفراج عن المحتجز المتبقي */
  defectsLiabilityMonths?: number | null
  /**
   * البند 5 (IFRS 15): أساس الاعتراف بالإيراد كما يحدده العقد — يُختار صراحة ولا
   * يُستنتج من القيود. غيابه = «غير محدد» فتُحجب أرقام مركز العقد ولا تُخمَّن.
   */
  revenueRecognition?: RevenueRecognitionBasis | null
  /** دليل الأساس من العقد (بند/صفحة/طبيعة الأعمال) — مطلوب عند تحديد الأساس. */
  revenueRecognitionEvidence?: string
  /** قيمة العقد كما وردت في العقد شاملة الضريبة (إن كان العقد شاملاً) — للتوثيق فقط. */
  contractGrossMinor?: number | null
  /** نسبة الضريبة التي فُكّت من القيمة الشاملة؛ contractValueMinor هو الصافي دائماً. */
  contractVatPercent?: number | null
  /**
   * نوع العقد (2026-12-07): كيف تُقاس الأعمال وتُفوَّط. غيابه = قياسي (السلوك التاريخي).
   * انظر ContractType.
   */
  contractType?: ContractType | null
  /**
   * هامش تجاوز كميات العقد المسموح استخلاصه دون أمر تغيير (٪، 0–50) — للعقد القياسي
   * فقط؛ الكميات في BOQ تقديرية ويُعاد قياسها. المقطوعية لا تُسعَّر بالكميات ⇒ 0.
   */
  quantityTolerancePercent?: number | null
  /**
   * هوامش فئات التكلفة لعقد «تكلفة + هامش» (cost_plus، البند 2 — 2026-12-07): نسبة
   * صحيحة 0–200 لكل فئة (مواد/عمالة/معدات/باطن/أخرى)؛ الفئة الغائبة = 0٪. لا تُقرأ
   * إلا لنوع cost_plus — قراءة فقط، لا تخمين.
   */
  costPlusMargins?: Partial<Record<CostKind, number>> | null
  /** سقف اختياري (صافي بلا ضريبة، بالملّي) للمستحق التراكمي لعقد التكلفة + هامش — null = بلا سقف. */
  costPlusCeilingMinor?: number | null
}

/**
 * نوع العقد — يحدد كيف تُقاس الأعمال وتُفوَّط (سد فجوة «أنواع العقود» 2026-12-07):
 * • unit_rate  قياسي / إعادة قياس: كميات BOQ تقديرية؛ يُحصر المنفَّذ ويُفوَّط بسعر
 *   الوحدة. يُسمح بتجاوز كمية العقد حتى quantityTolerancePercent دون أمر تغيير
 *   (ممارسة FIDIC والعقود الحكومية: «الكميات تقديرية»)، وفوق الهامش يلزم أمر تغيير
 *   معتمد. المستخلص بالكميات هو الطبيعي، وبالنسب متاح.
 * • lump_sum  مقطوعية: القيمة ثابتة؛ يُقاس التقدم بنسبة الإنجاز ولا يُعاد تسعير
 *   الكميات. المستخلص بالنسب فقط؛ أوامر تغيير الكمية غير متاحة (نطاق جديد بقيمة فقط).
 * • cost_plus  تكلفة + هامش (البند 2 — 2026-12-07): لا يُسعَّر ببنود BOQ ولا بنِسب؛
 *   المستخلص = Σ التكاليف المؤهلة على المشروع (ح/ 5110) حتى تاريخه × (1 + هامش فئتها)
 *   تراكمياً − المستخلصات السابقة الصافية. التكلفة الموسومة «غير قابل للفوترة» تُستبعد.
 *   سقف اختياري costPlusCeilingMinor لا يتجاوزه التراكمي. الإيراد يُعترف به على مدى
 *   الزمن بطريقة التكلفة-إلى-التكلفة (IFRS 15) — انظر core/costPlus.ts.
 * غياب الحقل = قياسي — لا يُخمَّن لنفسه نوع آخر.
 */
export type ContractType = 'unit_rate' | 'lump_sum' | 'cost_plus'
export const CONTRACT_TYPE_LABELS: Record<ContractType, string> = {
  unit_rate: 'قياسي (إعادة قياس)',
  lump_sum: 'مقطوعية',
  cost_plus: 'تكلفة + هامش (Cost-Plus)',
}
export const QUANTITY_TOLERANCE_MAX_PERCENT = 50
/** أقصى هامش فئة لعقد التكلفة + هامش (٪) — هامش أعلى منه ليس تكلفة + هامش بل تسعير حر. */
export const COST_PLUS_MARGIN_MAX_PERCENT = 200
export const COST_KINDS: readonly CostKind[] = ['materials', 'labor', 'equipment', 'subcontract', 'other']

/** تحقق حقلي نوع العقد وهامش الكميات وهوامش التكلفة — يُستدعى من الإنشاء/التعديل/تعديل البنود وحارس اللقطة. */
export function validateContractTypeFields(p: Pick<Project, 'contractType' | 'quantityTolerancePercent' | 'costPlusMargins' | 'costPlusCeilingMinor'>): string[] {
  const errors: string[] = []
  if (p.contractType != null && p.contractType !== 'unit_rate' && p.contractType !== 'lump_sum' && p.contractType !== 'cost_plus') errors.push('نوع العقد غير معروف')
  const tol = p.quantityTolerancePercent ?? 0
  if (!Number.isInteger(tol) || tol < 0 || tol > QUANTITY_TOLERANCE_MAX_PERCENT) errors.push(`هامش تجاوز الكميات بين 0 و${QUANTITY_TOLERANCE_MAX_PERCENT}٪`)
  if (p.contractType === 'lump_sum' && tol !== 0) errors.push('العقد المقطوعي لا يُسعَّر بالكميات — اترك هامش التجاوز صفراً')
  if (p.contractType === 'cost_plus' && tol !== 0) errors.push('عقد التكلفة + هامش لا يُسعَّر بالكميات — اترك هامش التجاوز صفراً')
  const margins = p.costPlusMargins ?? null
  if (margins && typeof margins === 'object') {
    let nonzero = false
    for (const [kind, pct] of Object.entries(margins) as [string, number | undefined][]) {
      if (!(COST_KINDS as readonly string[]).includes(kind)) { errors.push('فئة هامش غير معروفة'); continue }
      if (pct == null) continue
      nonzero = nonzero || pct !== 0
      if (!Number.isInteger(pct) || pct < 0 || pct > COST_PLUS_MARGIN_MAX_PERCENT) errors.push(`هامش فئة «${COST_KIND_LABELS[kind as CostKind].nameAr}» بين 0 و${COST_PLUS_MARGIN_MAX_PERCENT}٪`)
    }
    if (p.contractType !== 'cost_plus' && nonzero) errors.push('هوامش الفئات تُدخل لعقد «تكلفة + هامش» فقط — اختر النوع أولاً أو أدخل صفراً')
  } else if (margins != null) errors.push('هوامش الفئات غير صالحة')
  const ceiling = p.costPlusCeilingMinor ?? null
  if (ceiling != null && (!Number.isSafeInteger(ceiling) || ceiling < 0)) errors.push('سقف عقد التكلفة + هامش غير صالح')
  if (p.contractType !== 'cost_plus' && (ceiling ?? 0) > 0) errors.push('السقف التعاقدي يُدخل لعقد «تكلفة + هامش» فقط')
  return errors
}

/** نوع العقد الفعلي: الغياب يعني قياسياً (سلوك تاريخي) — دالة قراءة لا تخمين نوع آخر. */
export function projectContractType(p: Pick<Project, 'contractType'>): ContractType {
  return p.contractType ?? 'unit_rate'
}

/** هامش تجاوز الكميات الفعلي للمشروع: القياسي فقط؛ المقطوعي صفر دائماً (لا يُسعَّر بالكميات). */
export function projectQuantityTolerancePercent(p: Pick<Project, 'contractType' | 'quantityTolerancePercent'>): number {
  return projectContractType(p) === 'unit_rate' ? (p.quantityTolerancePercent ?? 0) : 0
}

/**
 * هوامش فئات التكلفة الفعلية — لعقد التكلفة + هامش فقط؛ غيره أصفار (لا تُقرأ هوامش
 * محفوظة لنوع آخر). الفئة الغائبة = 0٪.
 */
export function projectCostPlusMargins(p: Pick<Project, 'contractType' | 'costPlusMargins'>): Record<CostKind, number> {
  const zero: Record<CostKind, number> = { materials: 0, labor: 0, equipment: 0, subcontract: 0, other: 0 }
  if (projectContractType(p) !== 'cost_plus') return zero
  const m = p.costPlusMargins ?? {}
  for (const kind of COST_KINDS) zero[kind] = Number.isInteger(m[kind]) ? (m[kind] as number) : 0
  return zero
}

/** السقف التعاقدي الفعلي لعقد التكلفة + هامش (صافي بالملّي) — null حين لا سقف أو لا نوع cost_plus. */
export function projectCostPlusCeilingMinor(p: Pick<Project, 'contractType' | 'costPlusCeilingMinor'>): number | null {
  if (projectContractType(p) !== 'cost_plus') return null
  const cap = p.costPlusCeilingMinor ?? null
  return cap != null && Number.isSafeInteger(cap) && cap > 0 ? cap : null
}

/**
 * التحقق من أمر السقف (cost_plus) قبل إنشائه: لعقد تكلفة + هامش فقط، والسقف الجديد مبلغ صحيح
 * موجب يختلف عن السقف الحالي. أما «لا يهبط تحت المستخلصات التراكمية» فيُتحقق عند الاعتماد في
 * المخزن (يحتاج قراءة المستخلصات). نقية — ترمي عند نوع غير معروف في المشروع فقط.
 */
export function validateCostPlusCeilingChange(project: Pick<Project, 'contractType' | 'costPlusCeilingMinor'>, toMinor: number): string[] {
  const errors: string[] = []
  if (projectContractType(project) !== 'cost_plus') errors.push('أمر السقف لعقد تكلفة + هامش فقط')
  if (!Number.isSafeInteger(toMinor) || toMinor <= 0) errors.push('السقف الجديد مبلغ صحيح موجب بالوحدة الصغرى')
  else if (projectCostPlusCeilingMinor(project) === toMinor) errors.push('السقف الجديد يطابق السقف الحالي')
  return errors
}

/** قيمة هامش فئة على تكلفة مؤهلة: التكلفة × النسبة ÷ 100 بأقرب وحدة صغرى (سالب يبقى سالباً). */
export function costPlusMarkupMinor(eligibleMinor: number, marginPercent: number): number {
  return Math.round((eligibleMinor * marginPercent) / 100)
}

/** سقف الكمية التراكمية (بالملّي) المسموح استخلاصه لبند دون أمر تغيير: كمية العقد × (1 + الهامش). */
export function quantityCeilingMilli(contractQty: number, tolerancePercent: number | null | undefined): number {
  const tol = tolerancePercent ?? 0
  return Math.round(contractQty * 1000 * (100 + tol) / 100)
}

export function validateProject(p: Pick<Project, 'nameAr' | 'contractValueMinor' | 'retentionPercent'>): string[] {
  const errors: string[] = []
  if (!p.nameAr.trim()) errors.push('اسم المشروع مطلوب')
  if (!Number.isInteger(p.contractValueMinor) || p.contractValueMinor <= 0) errors.push('قيمة العقد يجب أن تكون موجبة')
  if (p.retentionPercent < 0 || p.retentionPercent > 20) errors.push('نسبة المحتجز بين 0 و20٪')
  return errors
}

/* ─── البند 5 — IFRS 15: أساس الاعتراف بالإيراد ومركز العقد (عرض إفصاح لا يُرحّل) ───
   القيود المعتمدة تبقى قيود المستخلصات (4107/1104/1105/2102)؛ ما هنا **قراءة** تجيب:
   ماذا يجب أن يُظهر المركز المالي وفق الأساس التعاقدي المختار؟ إن خالف ما رُحّل،
   يظهر الفرق صراحة للتسوية اليدوية — لا تُنشأ قيود تلقائية ولا تُعدَّل مستندات. */

export type RevenueRecognitionBasis = 'over_time' | 'point_in_time'

export const REVENUE_RECOGNITION_LABELS: Record<RevenueRecognitionBasis, string> = {
  over_time: 'على مدى الزمن',
  point_in_time: 'عند نقطة زمنية (التسليم)',
}

export const REVENUE_RECOGNITION_EVIDENCE_MAX = 300

export type ContractPositionStatus = 'unspecified' | 'aligned' | 'before_handover' | 'after_handover'

export interface ContractPosition {
  basis: RevenueRecognitionBasis | null
  status: ContractPositionStatus
  /** الأعمال المفوترة صافية الإشعارات الدائنة، قبل الضريبة — من المستخلصات المثبتة. */
  billedNetMinor: Minor
  /** الإيراد الذي يقتضيه الأساس حتى تاريخه؛ null حين لا أساس. */
  recognizedRevenueMinor: Minor | null
  /** أصل العقد = إيراد معترف به لم يُفوتر (recognized − billed) موجباً. */
  contractAssetMinor: Minor | null
  /** التزام العقد = مفوتر لم يُعترف به (billed − recognized) موجباً. */
  contractLiabilityMinor: Minor | null
  handoverDate: string | null
  /** ملاحظة حدود بالعربية تُعرض كما هي في الشاشة والطباعة. */
  note: string
}

export function validateRevenueRecognition(input: {
  basis: RevenueRecognitionBasis | null | undefined
  evidence: string | undefined
}): string[] {
  const errors: string[] = []
  const basis = input.basis ?? null
  if (basis != null && basis !== 'over_time' && basis !== 'point_in_time') errors.push('أساس الاعتراف بالإيراد غير صالح')
  const evidence = (input.evidence ?? '').trim()
  if (basis != null && !evidence) errors.push('دليل أساس الاعتراف من العقد مطلوب (بند/طبيعة الأعمال)')
  if (evidence.length > REVENUE_RECOGNITION_EVIDENCE_MAX) errors.push(`دليل أساس الاعتراف بحد أقصى ${REVENUE_RECOGNITION_EVIDENCE_MAX} حرف`)
  if (basis == null && evidence) errors.push('اختر أساس الاعتراف أولاً أو احذف دليله')
  return errors
}

export interface ContractPositionInput {
  project: Pick<Project, 'revenueRecognition' | 'actualHandoverDate'> & Partial<Pick<Project, 'contractType'>> & { contractEffectiveMinor: Minor }
  billedNetMinor: Minor
  extractsCount: number
}

export function contractPosition(input: ContractPositionInput): ContractPosition {
  const { project, billedNetMinor, extractsCount } = input
  const basis = project.revenueRecognition ?? null
  const handover = project.actualHandoverDate ?? null
  if (basis == null) {
    return {
      basis: null, status: 'unspecified', billedNetMinor, recognizedRevenueMinor: null, contractAssetMinor: null, contractLiabilityMinor: null,
      handoverDate: handover,
      note: 'أساس الاعتراف بالإيراد غير محدد في العقد — تُحجب أرقام أصل/التزام العقد ولا تُخمَّن. حدّده من بيانات المشروع مع دليل العقد.',
    }
  }
  if (basis === 'over_time' && projectContractType(project) === 'cost_plus') {
    // البند 2 — عقد تكلفة + هامش: التكلفة-إلى-تكلفة تعطي إيراداً معترفاً به = المؤهلة × (1+هامش) = المفوتر؛
    // لا WIP غير مستخلص ما دام المستخلص يُبنى من التكاليف (الفارق فقط تكاليف لم تُستخلص بعد — تُذكر).
    return {
      basis, status: 'aligned', billedNetMinor, recognizedRevenueMinor: billedNetMinor, contractAssetMinor: 0, contractLiabilityMinor: 0,
      handoverDate: handover,
      note: 'عقد تكلفة + هامش على مدى الزمن بطريقة التكلفة-إلى-التكلفة (IFRS 15): الإيراد المعترف به = التكلفة المؤهلة × (1 + هامش فئتها) وهو ما تُرخّله المستخلصات (4107)؛ نسبة الإنجاز = المؤهلة ÷ موازنة الفئات (إن أُدخلت) وتُعرض في محرر المستخلص. التكاليف المؤهلة التي لم تُستخلص بعد أصل عقد محتمل يُقاس بإصدار المستخلص.',
    }
  }
  if (basis === 'over_time') {
    // النظام يعترف بالإيراد بالمستخلصات المعتمدة (4107) — أي الإيراد المعترف به = المفوتر الصافي.
    // الأعمال المنفذة غير المستخلصة (WIP) لا تُقاس هنا بنسبة إنجاز مستقلة؛ يُذكر صراحة.
    return {
      basis, status: 'aligned', billedNetMinor, recognizedRevenueMinor: billedNetMinor, contractAssetMinor: 0, contractLiabilityMinor: 0,
      handoverDate: handover,
      note: 'على مدى الزمن: الإيراد المعترف به = المستخلصات المعتمدة صافية الإشعارات (4107)، فلا أصل ولا التزام عقد من الفوترة. الأعمال المنفذة غير المستخلصة (WIP) لا تُقاس بنسبة إنجاز مستقلة هنا — سجّلها بتسوية يدوية موثقة إن لزم.',
    }
  }
  // point_in_time: لا إيراد قبل التسليم؛ المفوتر قبله التزام عقد (إيراد غير مكتسب)، وبعده يُعترف بالعقد الفعلي كاملاً.
  if (!handover) {
    return {
      basis, status: 'before_handover', billedNetMinor, recognizedRevenueMinor: 0, contractAssetMinor: 0, contractLiabilityMinor: billedNetMinor,
      handoverDate: null,
      note: extractsCount > 0
        ? 'نقطة زمنية قبل التسليم: الإيراد المعترف به صفر وفق الأساس التعاقدي، وكل المفوتر التزام عقد (إيراد غير مكتسب) — بينما قيود المستخلصات رحّلته إيراداً (4107). تسوية الفرق يدوية موثقة عند إعداد القوائم.'
        : 'نقطة زمنية قبل التسليم: لا فوترة بعد — لا أصل ولا التزام عقد.',
    }
  }
  const recognized = project.contractEffectiveMinor
  const diff = recognized - billedNetMinor
  return {
    basis, status: 'after_handover', billedNetMinor, recognizedRevenueMinor: recognized,
    contractAssetMinor: diff > 0 ? diff : 0, contractLiabilityMinor: diff < 0 ? -diff : 0, handoverDate: handover,
    note: diff > 0
      ? 'بعد التسليم: الإيراد المعترف به = قيمة العقد الفعلية؛ ما لم يُفوتر بعد أصل عقد (مستحق غير مفوتر) حتى إصدار مستخلصه.'
      : diff < 0
        ? 'بعد التسليم: المفوتر يزيد على قيمة العقد الفعلية — الفائق التزام عقد (أو مستخلص زائد) يحتاج مراجعة/أمر تغيير.'
        : 'بعد التسليم: المفوتر = قيمة العقد الفعلية — لا أصل ولا التزام عقد.',
  }
}

/**
 * فكّ ضريبة شاملة من قيمة عقد: الصافي = الإجمالي × 100 ÷ (100 + النسبة)، بأقرب وحدة صغرى.
 * الإجمالي سالب أو نسبة خارج [0, 100] تُرفض — لا تُخمَّن قيمة عقد.
 */
export function netFromInclusiveVat(grossMinor: Minor, vatPercent: number): Minor {
  if (!Number.isSafeInteger(grossMinor) || grossMinor < 0) throw new FinancialDataReviewError('قيمة العقد الشاملة', 'قيمة غير صحيحة')
  if (!Number.isFinite(vatPercent) || vatPercent < 0 || vatPercent > 100) throw new FinancialDataReviewError('نسبة الضريبة', 'نسبة غير صالحة')
  return Math.round((grossMinor * 100) / (100 + vatPercent))
}

export const CONTRACT_VAT_PERCENTS = [0, 5, 15] as const

/**
 * حارس اللقطة (الدمج/الاستعادة/المزامنة): القيمة الشاملة لا تنفصل عن صافيها ونسبتها،
 * وأساس الاعتراف لا ينفصل عن دليله. السجلات القديمة بلا هذه الحقول تمرّ كما هي — لا
 * يُختلق لها شيء؛ والمتناقض يُرفض كاملاً لا يُصحَّح جزئياً.
 */
export function assertProjectContractFieldsSafe(snapshot: Record<string, unknown>): void {
  const projects = snapshot.projects
  if (!Array.isArray(projects)) return
  for (const row of projects as unknown[]) {
    if (!row || typeof row !== 'object') continue
    const project = row as Record<string, unknown>
    const gross = project.contractGrossMinor ?? null
    const percent = project.contractVatPercent ?? null
    if (gross != null || percent != null) {
      if (typeof gross !== 'number' || !Number.isSafeInteger(gross) || typeof percent !== 'number' || !Number.isInteger(percent)) throw new Error('قيمة العقد الشاملة ونسبة ضريبتها يُحفظان معاً — لقطة غير متطابقة')
      if (netFromInclusiveVat(gross, percent) !== project.contractValueMinor) throw new Error('قيمة العقد (الصافي) لا تطابق القيمة الشاملة بعد فك الضريبة — لقطة غير متطابقة')
    }
    if (project.revenueRecognition != null && (project.revenueRecognition !== 'over_time' && project.revenueRecognition !== 'point_in_time')) throw new Error('أساس الاعتراف بالإيراد غير صالح — لقطة غير متطابقة')
    const typeErrors = validateContractTypeFields(project as unknown as Pick<Project, 'contractType' | 'quantityTolerancePercent'>)
    if (typeErrors.length) throw new Error(`${typeErrors[0]} — لقطة غير متطابقة`)
    if (project.revenueRecognition != null && (typeof project.revenueRecognitionEvidence !== 'string' || !project.revenueRecognitionEvidence.trim())) throw new Error('أساس الاعتراف بالإيراد بلا دليل من العقد — لقطة غير متطابقة')
  }
}

/** نهاية تقويمية استرشادية فقط: لا تثبت التسليم أو حق التحصيل التعاقدي. */
export function retentionReleaseDueDate(p: Pick<Project, 'actualHandoverDate' | 'defectsLiabilityMonths'>): string | null {
  const date = p.actualHandoverDate, months = p.defectsLiabilityMonths
  // Date.UTC يعيد تفسير السنوات 0–99 كـ1900–1999؛ لا نخمّن تاريخاً تاريخياً هنا.
  if (typeof date !== 'string' || !isValidExpiryDate(date) || Number(date.slice(0, 4)) < 100 || typeof months !== 'number' || !Number.isInteger(months) || months < 0 || months > 1200) return null
  const result = addCalendarMonths(date, months)
  return isValidExpiryDate(result) ? result : null
}

export interface RetentionDueWarning {
  projectId: number
  projectNameAr: string
  dueDate: string
  daysLeft: number
  remainingRetentionMinor: Minor
}

type RetentionProject = Pick<Project, 'id' | 'nameAr' | 'actualHandoverDate' | 'defectsLiabilityMonths'>
type RetentionReviewProject = { projectId: number; projectNameAr: string }

/** تاريخ نهاية الضمان المدخل مؤشر لا إثبات استحقاق؛ القيم المالية مصدرها المستدعي. */
export function retentionDueWarnings(
  projects: readonly RetentionProject[],
  remaining: (projectId: number) => Minor,
  todayIso: string,
  warnDays = 30,
  reviewSink?: { review: RetentionReviewProject[]; scheduleReview: RetentionReviewProject[] },
): RetentionDueWarning[] {
  const due: RetentionDueWarning[] = []
  const today = typeof todayIso === 'string' ? todayIso.slice(0, 10) : ''
  const validToday = isValidExpiryDate(today) && Number.isSafeInteger(warnDays) && warnDays >= 0
  for (const project of projects) {
    const ref = { projectId: project.id, projectNameAr: project.nameAr }
    let amount: number
    try {
      amount = remaining(project.id)
      if (!Number.isSafeInteger(amount) || amount < 0) throw new FinancialDataReviewError('محتجز المشروع')
    } catch (error) {
      if (!(error instanceof FinancialDataReviewError) || !reviewSink) throw error
      reviewSink.review.push(ref)
      continue
    }
    if (amount === 0) continue
    const dueDate = retentionReleaseDueDate(project)
    if (!dueDate || !validToday) { reviewSink?.scheduleReview.push(ref); continue }
    const daysLeft = Math.round((Date.parse(`${dueDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
    if (daysLeft <= warnDays) due.push({ ...ref, dueDate, daysLeft, remainingRetentionMinor: amount })
  }
  return due.sort((a, b) => a.daysLeft - b.daysLeft)
}

/** يفحص كل المشاريع حتى لو كان تاريخ التسليم مجهولاً؛ لا يحوّل فشل الأدلة إلى رصيد صفر. */
export function retentionWarningsWithReview(
  projects: readonly RetentionProject[],
  remaining: (projectId: number) => Minor,
  todayIso: string,
  warnDays = 30,
): { due: RetentionDueWarning[]; review: RetentionReviewProject[]; scheduleReview: RetentionReviewProject[] } {
  const sink: { review: RetentionReviewProject[]; scheduleReview: RetentionReviewProject[] } = { review: [], scheduleReview: [] }
  const due = retentionDueWarnings(projects, remaining, todayIso, warnDays, sink)
  return { due, ...sink }
}

/**
 * خطابات ضمان اقتربت/تجاوزت تاريخ انتهائها — تُغذّي جرس التنبيهات المركزي
 * (سد فجوة تقرير النشاط #11: الشارة كانت داخل شاشة الضمانات فقط، بلا وصول مركزي).
 */
export interface BondComplianceWarning {
  bondId: number
  bondNumber: string
  dueDate: string
  daysLeft: number
}

export function bondComplianceWarnings(
  bonds: readonly { id: number; bondNumber: string; status: string; expiryDate: string }[],
  todayIso: string,
  warnDays = 30,
): BondComplianceWarning[] {
  const today = todayIso.slice(0, 10)
  const todayMs = Date.parse(`${today}T00:00:00Z`)
  const out: BondComplianceWarning[] = []
  for (const b of bonds) {
    if (b.status !== 'active') continue
    const daysLeft = Math.round((Date.parse(`${b.expiryDate}T00:00:00Z`) - todayMs) / 86_400_000)
    if (daysLeft <= warnDays) out.push({ bondId: b.id, bondNumber: b.bondNumber, dueDate: b.expiryDate, daysLeft })
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft)
}

/* ─── المستخلصات ─── */

export interface ExtractTotals {
  grossMinor: Minor // قيمة الأعمال بالمستخلص
  vatMinor: Minor
  retentionMinor: Minor // المحتجز (من قيمة الأعمال قبل الضريبة)
  dueMinor: Minor // المستحق تحصيله = قيمة + ضريبة − محتجز
}

export function computeExtractTotals(grossMinor: Minor, retentionPercent: number, vatPercent: number): ExtractTotals {
  if (!Number.isInteger(grossMinor) || grossMinor <= 0) throw new Error('قيمة المستخلص يجب أن تكون موجبة')
  if (vatPercent < 0 || vatPercent > 100) throw new Error('نسبة الضريبة بين 0 و100')
  if (retentionPercent < 0 || retentionPercent > 20) throw new Error('نسبة المحتجز بين 0 و20٪')
  const vat = Math.round((grossMinor * vatPercent) / 100)
  const retention = Math.round((grossMinor * retentionPercent) / 100)
  return { grossMinor, vatMinor: vat, retentionMinor: retention, dueMinor: grossMinor + vat - retention }
}

/**
 * قيد المستخلص المتوازن:
 *   من ح/ 1101|1104 المستحق + 1105 المحتجز ← إلى ح/ 4107 إيراد + 2102 ضريبة
 */
export function buildExtractEntry(t: ExtractTotals, payment: 'cash' | 'credit', label: string, treasury = '1101'): JournalLine[] {
  const lines: JournalLine[] = [
    { accountCode: payment === 'cash' ? treasury : '1104', debit: t.dueMinor, credit: 0, note: `مستحق ${label}` },
  ]
  if (t.retentionMinor > 0) lines.push({ accountCode: '1105', debit: t.retentionMinor, credit: 0, note: 'محتجز ضمان أعمال' })
  lines.push({ accountCode: '4107', debit: 0, credit: t.grossMinor, note: 'إيراد مقاولات' })
  if (t.vatMinor > 0) lines.push({ accountCode: '2102', debit: 0, credit: t.vatMinor, note: 'ض.ق.م' })
  assertBalanced(lines)
  return lines
}

/* ─── تكاليف المشروع ─── */

export type CostKind = 'materials' | 'labor' | 'equipment' | 'subcontract' | 'other'

export const COST_KIND_LABELS: Record<CostKind, { nameAr: string; icon: string }> = {
  materials: { nameAr: 'مواد وخامات', icon: '🧱' },
  labor: { nameAr: 'عمالة', icon: '👷' },
  equipment: { nameAr: 'معدات', icon: '🚜' },
  subcontract: { nameAr: 'مقاول باطن', icon: '🤝' },
  other: { nameAr: 'أخرى', icon: '📎' },
}

/**
 * تصنيف مصروف مشروع حرّ يقرأه المستخدم بلغة الموقع («وقود ومحروقات»،
 * «أتعاب مكتب هندسي»…) بينما يبقى `kind` هو حوض التجميع المحاسبي الخمسة
 * الذي تقوم عليه الموازنات والانحرافات وربحية المشروع — فالحرية في التسمية
 * لا تكسر أي تقرير قائم. التصنيفات تنمو من نافذة المصروف عبر «أخرى…»
 * وتُحفظ دائماً في قائمة المنشأة (اعتماد المالك لنموذج N-04 الحي 2026-10-22).
 */
export interface ProjectExpenseCategory {
  id: number
  nameAr: string
  /** حوض التجميع المحاسبي الذي تؤول إليه مصروفات هذا التصنيف */
  kind: CostKind
  /** تصنيف مزروع مع النظام (لا يفرّقه شيء وظيفياً — وسم توثيقي) */
  system?: boolean
}

/** القائمة الافتراضية كما اعتمدها المالك في النموذج الحي + «مقاول باطن» لتغطية الأحواض الخمسة */
export const DEFAULT_PROJECT_EXPENSE_CATEGORIES: readonly ProjectExpenseCategory[] = [
  { id: 1, nameAr: 'مواد خام', kind: 'materials', system: true },
  { id: 2, nameAr: 'وقود ومحروقات', kind: 'equipment', system: true },
  { id: 3, nameAr: 'عمالة يومية', kind: 'labor', system: true },
  { id: 4, nameAr: 'نقل وشحن', kind: 'other', system: true },
  { id: 5, nameAr: 'صيانة معدات', kind: 'equipment', system: true },
  { id: 6, nameAr: 'إيجار معدات', kind: 'equipment', system: true },
  { id: 7, nameAr: 'رسوم وتراخيص', kind: 'other', system: true },
  { id: 8, nameAr: 'ضيافة موقع', kind: 'other', system: true },
  { id: 9, nameAr: 'مقاول باطن', kind: 'subcontract', system: true },
]

/** تطبيع اسم تصنيف للمقارنة ومنع التكرار (تشذيب + ضغط المسافات + حروف صغيرة) */
export function normalizeExpenseCategoryName(nameAr: string): string {
  return nameAr.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** قيد تكلفة: 5110 ← 1101 نقدي أو 2101 آجل (مورد/مقاول باطن) */
/**
 * قيد تكلفة المشروع — عزل الضريبة (طلب المالك: ربحية المشروع صافية من الضريبة):
 * المبلغ الصافي وحده يدخل 5110 (وتقارير الربحية)، وض.ق.م المدخلات القابلة للخصم
 * تُقيَّد مدينة على 2102 — للمنشآت المسجلة ضريبياً. غير المسجل يتركها 0
 * فتبقى الضريبة ضمن التكلفة (المعالجة المحاسبية الصحيحة لغير المسجل).
 */
export function buildProjectCostEntry(amountMinor: Minor, payment: 'cash' | 'credit' | 'mixed', label: string, treasury = '1101', inputVatMinor: Minor = 0, paidMinor?: Minor): JournalLine[] {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new Error('قيمة التكلفة يجب أن تكون موجبة')
  if (!Number.isInteger(inputVatMinor) || inputVatMinor < 0) throw new Error('ضريبة المدخلات لا تكون سالبة')
  const grossMinor = amountMinor + inputVatMinor
  // توحيد قاعدة السداد في كل الأنشطة: ادفع جزءاً الآن والباقي على المورد
  const paid = paidMinor ?? (payment === 'cash' ? grossMinor : 0)
  if (!Number.isInteger(paid) || paid < 0 || paid > grossMinor) throw new Error('المدفوع يجب أن يكون بين صفر وإجمالي التكلفة')
  const lines: JournalLine[] = [
    { accountCode: '5110', debit: amountMinor, credit: 0, note: `تكلفة ${label}` },
  ]
  if (inputVatMinor > 0) lines.push({ accountCode: '2102', debit: inputVatMinor, credit: 0, note: 'ض.ق.م مدخلات قابلة للخصم' })
  if (paid > 0) lines.push({ accountCode: treasury, debit: 0, credit: paid, note: 'سداد نقدي/بنكي' })
  if (grossMinor - paid > 0) lines.push({ accountCode: '2101', debit: 0, credit: grossMinor - paid, note: 'مستحق للمورد' })
  assertBalanced(lines)
  return lines
}

/** قيد الإفراج عن المحتجز بعد التسليم النهائي: 1101 ← 1105 */
export function buildRetentionReleaseEntry(amountMinor: Minor, label: string, treasury = '1101'): JournalLine[] {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new Error('لا محتجزات للإفراج عنها')
  const lines: JournalLine[] = [
    { accountCode: treasury, debit: amountMinor, credit: 0, note: `تحصيل محتجز ${label}` },
    { accountCode: '1105', debit: 0, credit: amountMinor, note: 'إفراج عن محتجز ضمان' },
  ]
  assertBalanced(lines)
  return lines
}

/* ─── ربحية المشروع ─── */

export interface ProjectProfit {
  extractedMinor: Minor // إجمالي المستخلصات (قيمة الأعمال)
  /** صافي إيراد الفواتير البيع الإضافية المرتبطة بالمشروع ومرتجعاتها — من الدفتر بعد مطابقة كل مستند بقيدة */
  additionalRevenueMinor: Minor
  costsMinor: Minor
  /** تكلفة الفواتير الإضافية (5101 والمصروفات الداخلية لها) ومرتجعاتها — من الدفتر؛ منفصلة عن تكاليف المشروع */
  additionalCostMinor: Minor
  additionalSalesCount: number
  additionalReturnsCount: number
  costsByKind: Record<CostKind, Minor>
  profitMinor: Minor // المستخلصات + إيراد الإضافيات − التكاليف − تكلفة الإضافيات
  marginPercent: number // هامش الربح ٪ من إجمالي الإيراد (المستخلصات + الإضافيات)
  progressPercent: number // نسبة الإنجاز = المستخلصات ÷ قيمة العقد (الإضافيات لا تُعدّ إنجاز أعمال)
  retentionHeldMinor: Minor // محتجزات لم يُفرج عنها بعد
}

/** الفواتير الإضافية المدرَجة في الربح — ناتج `projectAdditionalSales` المطابَق بالدفتر؛ غيابه = لا إضافيات. */
export interface ProjectProfitAdditional { revenueMinor: Minor; costMinor: Minor; salesCount: number; returnsCount: number }

export function projectProfit(
  project: Pick<Project, 'contractValueMinor'>,
  extracts: readonly { grossMinor: Minor; retentionMinor: Minor }[],
  costs: readonly { kind: CostKind; amountMinor: Minor }[],
  releasedRetentionMinor: Minor,
  additional?: ProjectProfitAdditional | null,
): ProjectProfit {
  let extracted: number, retained: number, total = 0, profit: number, revenue = 0, additionalCost = 0
  const byKind: Record<CostKind, Minor> = { materials: 0, labor: 0, equipment: 0, subcontract: 0, other: 0 }
  try {
    extracted = extracts.reduce((a, e) => addMinor(a, e.grossMinor), 0)
    retained = extracts.reduce((a, e) => addMinor(a, e.retentionMinor), 0)
    for (const c of costs) {
      if (!(c.kind in byKind)) throw new Error('تصنيف تكلفة غير صالح')
      byKind[c.kind] = addMinor(byKind[c.kind], c.amountMinor)
      total = addMinor(total, c.amountMinor)
    }
    revenue = addMinor(extracted, additional?.revenueMinor ?? 0)
    additionalCost = additional?.costMinor ?? 0
    profit = addMinor(addMinor(revenue, -total), -additionalCost)
    addMinor(retained, -releasedRetentionMinor)
  } catch {
    throw new FinancialDataReviewError('تكاليف وربحية المشروع', 'قيمة غير صحيحة أو مجموع خارج النطاق الآمن')
  }
  return {
    extractedMinor: extracted,
    additionalRevenueMinor: additional?.revenueMinor ?? 0,
    costsMinor: total,
    additionalCostMinor: additionalCost,
    additionalSalesCount: additional?.salesCount ?? 0,
    additionalReturnsCount: additional?.returnsCount ?? 0,
    costsByKind: byKind,
    profitMinor: profit,
    marginPercent: revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : 0,
    progressPercent: project.contractValueMinor > 0 ? Math.min(100, Math.round((extracted / project.contractValueMinor) * 1000) / 10) : 0,
    retentionHeldMinor: Math.max(0, retained - releasedRetentionMinor),
  }
}

/* ─── بطاقة تقرير المشروع الشاملة (مركز تقارير المقاولات — طلب المالك) ─── */

/**
 * تقرير واحد لكل مشروع يجمع كل ما يحتاجه المالك في مكان واحد:
 * ربحية projectProfit (المستخلصات/التكاليف/الهامش/الإنجاز/المحتجز القائم)
 * + قيمة العقد الفعلية بأوامر التغيير (effectiveContractValue)
 * + المعلقة من أوامر التغيير (مسودات لم تدخل العقد بعد)
 * + الدفعات المقدمة (مستلمة/مستردة/متبقية — التزام 2109)
 * + ضريبة المستخلصات المحمّلة (معلومة ضريبية للإقرار).
 */
export interface ProjectReportCard extends ProjectProfit {
  contractOriginalMinor: Minor
  contractEffectiveMinor: Minor // الأصلية + أوامر التغيير المعتمدة/المستخلصة
  changeOrdersPendingMinor: Minor // صافي المسودات — لم تدخل العقد بعد
  changeOrdersApprovedCount: number
  extractsCount: number
  lastExtractDate: string | null
  vatChargedMinor: Minor // ض.ق.م المحمّلة على العميل عبر المستخلصات
  advancesReceivedMinor: Minor
  advancesRecoveredMinor: Minor
  advancesRemainingMinor: Minor
  /** البند 5 (IFRS 15): مركز العقد وفق الأساس التعاقدي — عرض إفصاح لا يُرحّل. */
  contractPosition: ContractPosition
  /** الحساب الختامي: العقد الفعلي × المنفَّذ × غير المنفَّذ/الزائد — قراءة لا تُرحّل. */
  finalAccount: ProjectFinalAccount
}

export function projectReportCard(
  project: Pick<Project, 'contractValueMinor' | 'revenueRecognition' | 'actualHandoverDate'> & Partial<Pick<Project, 'contractType'>>,
  extracts: readonly { grossMinor: Minor; vatMinor: Minor; retentionMinor: Minor; date: string }[],
  costs: readonly { kind: CostKind; amountMinor: Minor }[],
  releasedRetentionMinor: Minor,
  orders: readonly ChangeOrder[],
  advances: readonly { amountMinor: Minor; recoveredMinor: Minor }[],
  additional?: ProjectProfitAdditional | null,
): ProjectReportCard {
  const base = projectProfit(project, extracts, costs, releasedRetentionMinor, additional)
  const pending = orders.filter((o) => o.status === 'draft').reduce((a, o) => a + o.amountMinor, 0)
  const received = advances.reduce((a, x) => a + x.amountMinor, 0)
  const recovered = advances.reduce((a, x) => a + x.recoveredMinor, 0)
  const lastDate = extracts.reduce<string | null>((latest, e) => (!latest || e.date > latest ? e.date : latest), null)
  return {
    ...base,
    contractOriginalMinor: project.contractValueMinor,
    contractEffectiveMinor: effectiveContractValue(project.contractValueMinor, orders),
    changeOrdersPendingMinor: pending,
    changeOrdersApprovedCount: orders.filter((o) => o.status === 'approved' || o.status === 'invoiced').length,
    extractsCount: extracts.length,
    lastExtractDate: lastDate,
    vatChargedMinor: extracts.reduce((a, e) => a + e.vatMinor, 0),
    advancesReceivedMinor: received,
    advancesRecoveredMinor: recovered,
    advancesRemainingMinor: received - recovered,
    contractPosition: contractPosition({
      project: { ...project, contractEffectiveMinor: effectiveContractValue(project.contractValueMinor, orders) },
      billedNetMinor: base.extractedMinor,
      extractsCount: extracts.length,
    }),
    finalAccount: finalAccountStatement({
      contractOriginalMinor: project.contractValueMinor,
      contractEffectiveMinor: effectiveContractValue(project.contractValueMinor, orders),
      executedNetMinor: base.extractedMinor,
      retentionHeldMinor: base.retentionHeldMinor,
      retentionReleasedMinor: releasedRetentionMinor,
      advancesRemainingMinor: received - recovered,
    }),
  }
}

/* ─── عروض الأسعار والمناقصات (طلب المالك — مرجعية pro-acc) ─── */

/**
 * عرض السعر/المناقصة: مستند غير محاسبي (لا قيد) يسبق العقد —
 * draft → submitted → won | lost، والفائز يتحول لمشروع بضغطة واحدة.
 * إعادة الفتح (طلب المالك 2026-12-06 — سد فجوة «نهائية won/lost»): won → submitted
 * بشرط ألا يكون تحوّل لمشروع، وlost → submitted بسبب إلزامي؛ أما lost → won مباشرة
 * فتبقى مرفوضة (قرار البوابة الموثّق): يُعاد الفتح ثم يُعلن الفوز بخطوتين.
 */
export type QuotationStatus = 'draft' | 'submitted' | 'won' | 'lost'

export const QUOTATION_STATUS_LABELS: Record<QuotationStatus, { nameAr: string; icon: string }> = {
  draft: { nameAr: 'مسودة', icon: '📝' },
  submitted: { nameAr: 'مُقدَّم', icon: '📤' },
  won: { nameAr: 'فائز ✓', icon: '🏆' },
  lost: { nameAr: 'خاسر', icon: '❌' },
}

/** أسباب خسارة العرض (نمط pro-acc lost_reason) — إلزامي عند التسجيل كخاسر أو إعادة فتح خاسر */
export const QUOTATION_LOST_REASONS = ['price', 'competitor', 'cancelled', 'no_response', 'scope', 'qualified_out', 'other'] as const
export type QuotationLostReason = (typeof QUOTATION_LOST_REASONS)[number]
export const QUOTATION_LOST_REASON_LABELS: Record<QuotationLostReason, string> = {
  price: 'السعر أعلى من المنافسين',
  competitor: 'فاز منافس آخر',
  cancelled: 'أُلغي المشروع / طلب العميل',
  no_response: 'لا استجابة من العميل',
  scope: 'تغيّر نطاق الأعمال وأُعيد التسعير',
  qualified_out: 'استُبعد تأهيلياً',
  other: 'سبب آخر',
}
export function isQuotationLostReason(value: unknown): value is QuotationLostReason {
  return typeof value === 'string' && (QUOTATION_LOST_REASONS as readonly string[]).includes(value)
}

/** قنوات قبول العميل للعرض */
export const QUOTATION_ACCEPTANCE_CHANNELS = ['signature', 'email', 'whatsapp', 'phone', 'portal'] as const
export type QuotationAcceptanceChannel = (typeof QUOTATION_ACCEPTANCE_CHANNELS)[number]
export const QUOTATION_ACCEPTANCE_CHANNEL_LABELS: Record<QuotationAcceptanceChannel, string> = {
  signature: 'توقيع على نسخة العرض', email: 'بريد إلكتروني', whatsapp: 'واتساب', phone: 'تأكيد هاتفي', portal: 'بوابة العميل',
}

/** قناة إرسال/إخراج نسخة العرض */
export const QUOTATION_SEND_CHANNELS = ['whatsapp', 'pdf', 'print'] as const
export type QuotationSendChannel = (typeof QUOTATION_SEND_CHANNELS)[number]
export const QUOTATION_SEND_CHANNEL_LABELS: Record<QuotationSendChannel, string> = { whatsapp: 'واتساب (PDF)', pdf: 'PDF', print: 'طباعة' }

/** لقطة محتوى العرض لحظة حدث — مرجع «ما أُرسل للعميل» و«ما عُدّل» */
export interface QuotationSnapshot {
  titleAr: string
  validUntil: string
  notes: string
  discountPercent: number
  lines: QuotationLine[]
}
/** حدث في سجل العرض: تعديل محتوى · تغيير حالة · إرسال نسخة · قبول العميل */
export interface QuotationEvent {
  at: string
  by: string
  kind: 'edit' | 'status' | 'send' | 'acceptance'
  from?: QuotationStatus
  to?: QuotationStatus
  /** سبب التعديل/الخسارة/إعادة الفتح — إلزامي بعد التقديم */
  reason?: string
  note?: string
  channel?: QuotationSendChannel | QuotationAcceptanceChannel
  /** الإجمالي شامل الضريبة قبل الحدث وبعده */
  beforeMinor?: number
  afterMinor?: number
  /** لقطة المحتوى **قبل** التعديل أو **عند** الإرسال */
  snapshot?: QuotationSnapshot
}
/** عملات العروض الأجنبية القابلة للاختيار (العملة الأساسية للمنشأة تُستبعد في الواجهة) — رمز ورمز عملة وخانات عشرية */
export const QUOTATION_CURRENCIES: { code: string; symbol: string; decimals: number; nameAr: string }[] = [
  { code: 'USD', symbol: '$', decimals: 2, nameAr: 'دولار أمريكي' },
  { code: 'EUR', symbol: '€', decimals: 2, nameAr: 'يورو' },
  { code: 'GBP', symbol: '£', decimals: 2, nameAr: 'جنيه إسترليني' },
  { code: 'SAR', symbol: 'ر.س', decimals: 2, nameAr: 'ريال سعودي' },
  { code: 'AED', symbol: 'د.إ', decimals: 2, nameAr: 'درهم إماراتي' },
  { code: 'QAR', symbol: 'ر.ق', decimals: 2, nameAr: 'ريال قطري' },
  { code: 'KWD', symbol: 'د.ك', decimals: 3, nameAr: 'دينار كويتي' },
  { code: 'BHD', symbol: 'د.ب', decimals: 3, nameAr: 'دينار بحريني' },
  { code: 'OMR', symbol: 'ر.ع', decimals: 3, nameAr: 'ريال عماني' },
  { code: 'EGP', symbol: 'ج.م', decimals: 2, nameAr: 'جنيه مصري' },
]
/** إعدادات عملة العرض بالكود — undefined للعملة الأساسية/كود مجهول */
export function quotationCurrency(code: string | null | undefined): { code: string; symbol: string; decimals: number; nameAr: string } | undefined {
  const normalized = code?.trim().toUpperCase()
  return normalized ? QUOTATION_CURRENCIES.find((c) => c.code === normalized) : undefined
}

/** قالب شروط جاهز يُدرج في عرض السعر بضغطة (طلب المالك 2026-12-06 — قوالب شروط متعددة) */
export interface QuotationTermsTemplate {
  id: string
  nameAr: string
  text: string
}

/** نسبة خصم مقيدة 0–100 (قيمة غير عددية = 0) */
export function normalizeDiscountPercent(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0
}

export interface QuotationLine {
  /** صنف الكتالوج الذي أُدرج منه البند (سد فجوة «بنود حرّة بلا كتالوج» 2026-12-06) — اختياري: البند النصي الحر يبقى جائزاً */
  itemId?: number
  nameAr: string // اسم البند المختصر
  descriptionAr: string // وصف تفصيلي للأعمال
  qty: number
  unitAr: string // م2، م.ط، مقطوعية…
  unitPriceMinor: Minor
  /** خصم البند ٪ (طلب المالك 2026-12-06) — يُخصم من كمية × سعر الوحدة قبل الضريبة */
  discountPercent?: number
  /** نسبة ضريبة البند (طلب المالك: العرض كالفاتورة) — 0 = بلا ضريبة */
  vatPercent?: number
  /** السعر شامل الضريبة؟ true = مستخرجة من السعر، false/غياب = مضافة عليه */
  taxIncluded?: boolean
  /** التكلفة التقديرية للوحدة — أساس موازنة البند وتحليل EVM */
  estCostMinor: Minor
}

/** إجمالي البند قبل أي خصم = كمية × سعر وحدة (مقرَّب) */
export function quotationLineListMinor(line: QuotationLine): Minor {
  return Math.round(line.qty * line.unitPriceMinor)
}
/** خصم البند بالقرش — 0 بلا نسبة أو لقيمة غير عددية (الأقدم لا يرمي) */
export function quotationLineDiscountMinor(line: QuotationLine): Minor {
  const percent = normalizeDiscountPercent(line.discountPercent)
  if (!percent) return 0
  const gross = quotationLineListMinor(line)
  if (!Number.isSafeInteger(gross) || gross < 0) return 0
  return exactNonNegativePercent(gross, percent)
}
/** صافي البند بعد خصم البند وقبل خصم المستند والضريبة (يستخرج الضريبة إن كان السعر شاملاً) */
export function quotationLineNetMinor(line: QuotationLine): Minor {
  const gross = quotationLineListMinor(line) - quotationLineDiscountMinor(line)
  const percent = line.vatPercent ?? 0
  if (!percent) return gross
  return line.taxIncluded ? Math.round(gross * 100 / (100 + percent)) : gross
}
/** ضريبة البند — مستخرجة من السعر الشامل أو مضافة على الصافي */
export function quotationLineTaxMinor(line: QuotationLine): Minor {
  const percent = line.vatPercent ?? 0
  if (!percent) return 0
  const net = quotationLineNetMinor(line)
  // السعر الشامل ثابت؛ التقريب يُطبَّق مرة واحدة على الصافي والضريبة هي الباقي.
  return line.taxIncluded ? quotationLineListMinor(line) - quotationLineDiscountMinor(line) - net : Math.round(net * percent / 100)
}
/** إجمالي البند (بعد خصمه) شاملاً الضريبة */
export function quotationLineGrossMinor(line: QuotationLine): Minor {
  return quotationLineNetMinor(line) + quotationLineTaxMinor(line)
}

/** نصيب كل بند من الإجماليات بعد خصم البند وخصم المستند — نفس تقريب محرك الفاتورة (computeTotals v2) */
export interface QuotationLineAllocation {
  /** كمية × سعر الوحدة قبل الخصم */
  listMinor: Minor
  /** خصم البند + نصيبه من خصم المستند */
  discountMinor: Minor
  netMinor: Minor
  taxMinor: Minor
  totalMinor: Minor
}
/**
 * توزيع خصم المستند على البنود نسبياً بصافي كل بند بعد خصمه، بتقريب تراكمي (المجموع مضمون)،
 * ثم ضريبة كل بند بنسبته — تطابقاً حرفياً لمحرك الفاتورة حتى يُنقل العرض لفاتورة بالقرش.
 */
export function quotationLineAllocations(lines: readonly QuotationLine[], discountPercent = 0): QuotationLineAllocation[] {
  const docDiscount = normalizeDiscountPercent(discountPercent)
  const bases = lines.map((line) => quotationLineListMinor(line) - quotationLineDiscountMinor(line))
  const baseTotal = bases.reduce((a, b) => a + b, 0)
  const docDiscountMinor = baseTotal > 0 && docDiscount > 0 ? exactNonNegativePercent(baseTotal, docDiscount) : 0
  let processed = 0
  return lines.map((line, index) => {
    const list = quotationLineListMinor(line)
    const base = bases[index] ?? 0
    const previous = processed
    processed += base
    const share = docDiscountMinor > 0 && baseTotal > 0
      ? roundNonNegativeRatio(docDiscountMinor, processed, baseTotal) - roundNonNegativeRatio(docDiscountMinor, previous, baseTotal)
      : 0
    const afterDocument = base - share
    const percent = line.vatPercent ?? 0
    if (!percent || afterDocument <= 0) return { listMinor: list, discountMinor: list - afterDocument, netMinor: afterDocument, taxMinor: 0, totalMinor: afterDocument }
    if (line.taxIncluded) {
      const [net, tax] = splitExactInclusiveTax(afterDocument, percent)
      return { listMinor: list, discountMinor: list - afterDocument, netMinor: net, taxMinor: tax, totalMinor: afterDocument }
    }
    const tax = exactNonNegativePercent(afterDocument, percent)
    return { listMinor: list, discountMinor: list - afterDocument, netMinor: afterDocument, taxMinor: tax, totalMinor: afterDocument + tax }
  })
}

/** إجماليات العرض: صافٍ · ضريبة · شامل (طلب المالك: كالفاتورة) — بعد خصوم البنود وخصم المستند */
export function quotationTotals(lines: readonly QuotationLine[], discountPercent = 0): { listMinor: Minor; discountMinor: Minor; netMinor: Minor; taxMinor: Minor; grossMinor: Minor } {
  const hasDiscounts = normalizeDiscountPercent(discountPercent) > 0 || lines.some((line) => normalizeDiscountPercent(line.discountPercent) > 0)
  if (!hasDiscounts) {
    /* بلا خصومات: المعادلة التاريخية كما هي بالقرش (لا تغيير في سلوك العروض القائمة) */
    const list = lines.reduce((s, l) => s + quotationLineListMinor(l), 0)
    const netMinor = lines.reduce((s, l) => s + quotationLineNetMinor(l), 0)
    const taxMinor = lines.reduce((s, l) => s + quotationLineTaxMinor(l), 0)
    return { listMinor: list, discountMinor: 0, netMinor, taxMinor, grossMinor: netMinor + taxMinor }
  }
  const allocations = quotationLineAllocations(lines, discountPercent)
  const netMinor = allocations.reduce((s, a) => s + a.netMinor, 0)
  const taxMinor = allocations.reduce((s, a) => s + a.taxMinor, 0)
  return {
    listMinor: allocations.reduce((s, a) => s + a.listMinor, 0),
    discountMinor: allocations.reduce((s, a) => s + a.discountMinor, 0),
    netMinor,
    taxMinor,
    grossMinor: netMinor + taxMinor,
  }
}

/** إجمالي التكلفة التقديرية لبنود عرض */
export function quotationEstCost(lines: readonly QuotationLine[]): Minor {
  return lines.reduce((s, l) => s + Math.round(l.qty * l.estCostMinor), 0)
}

/** لقطة محتوى العرض لسجله */
export function quotationSnapshot(q: Pick<Quotation, 'titleAr' | 'validUntil' | 'notes' | 'discountPercent' | 'lines'>): QuotationSnapshot {
  return {
    titleAr: q.titleAr, validUntil: q.validUntil, notes: q.notes ?? '', discountPercent: normalizeDiscountPercent(q.discountPercent),
    lines: q.lines.map((line) => ({ ...line, discountPercent: normalizeDiscountPercent(line.discountPercent) })),
  }
}

export interface Quotation {
  id: number
  branchId?: number | null
  /** توافق العروض المخفية قديماً؛ الحذف الجديد يحتفظ بالرقم فقط في سجل مستقل. */
  deletedAt?: string
  quoteNumber: string // QT-0001
  kind: 'quotation' | 'tender' // عرض سعر | مناقصة
  clientName: string
  /** ربط إداري بسجل العميل — لا أثر محاسبياً (الذمة من الفاتورة فقط) */
  clientId: number | null
  /** لقطات جهة التواصل وقت إنشاء الربط أو تغييره، وليست بطاقة العميل الحالية. */
  customerContactHistory?: CustomerContactEvent[]
  titleAr: string
  /** تاريخ العرض — يُدخل صراحةً (افتراضياً اليوم) ويُطبع على المستند */
  date: string
  validUntil: string
  /** خصم على العرض كله ٪ — يُوزَّع على البنود نسبياً (طلب المالك 2026-12-06) */
  discountPercent?: number
  lines: QuotationLine[]
  status: QuotationStatus
  notes: string
  projectId: number | null // المشروع المتولد عند الفوز
  /** احتمالية الفوز 0–100 (نمط pro-acc win_probability) — أساس القيمة المتوقعة للمناقصات */
  winProbability: number
  /** التأمين الابتدائي المطلوب لدخول العطاء (bid bond) — للمتابعة؛ إصداره من خطابات الضمان */
  bidBondMinor: Minor
  /** سجل العرض: تعديلات (بلقطة ما قبلها وتغييرات الحالة والإرسال والقبول) — يُقرأ ولا يُحرر */
  events?: QuotationEvent[]
  /** سبب الخسارة — إلزامي عند lost */
  lostReason?: QuotationLostReason
  lostNote?: string
  /** تواريخ المراحل — أساس تقارير «متوسط أيام البت» والفوز بالشهر */
  submittedAt?: string
  wonAt?: string
  lostAt?: string
  /** المندوب/الموظف المسؤول عن العرض (طلب المالك 2026-12-06) — إسناد إداري بلا أثر مالي */
  salesRepEmployeeId?: number | null
  /** عرض مصدر النسخة عند «نسخ عرض» */
  copiedFromId?: number | null
  /** قبول العميل المسجَّل */
  acceptance?: { at: string; by: string; channel: QuotationAcceptanceChannel; note?: string }
  /**
   * عملة العرض (طلب المالك 2026-12-06): الأسعار تُحفظ دائماً بالعملة الأساسية للمنشأة (مصدر
   * حقيقة واحد لكل التقارير والتحويل)، وتُعرض وتُطبع بالعملة الأجنبية بسعر صرف العرض؛
   * أي أسعار تُدخل بالعملة الأجنبية تُحوَّل للأساسية عند الحفظ.
   */
  currency?: { code: string; rate: number }
}

/** انتهت صلاحية العرض؟ — مسودة أو مُقدَّم فقط (الفائز/الخاسر أُقفلوا بقرار) */
export function quotationExpired(q: Pick<Quotation, 'status' | 'validUntil'>, today: string): boolean {
  return (q.status === 'draft' || q.status === 'submitted') && !!q.validUntil && q.validUntil < today
}
/** تنتهي صلاحيته خلال أيام محددة (بما فيه المنتهي) */
export function quotationExpiringWithin(q: Pick<Quotation, 'status' | 'validUntil'>, today: string, days: number): boolean {
  if (q.status !== 'draft' && q.status !== 'submitted') return false
  if (!q.validUntil) return false
  const limit = addCalendarDays(today, days)
  return q.validUntil <= limit
}
/** فهرس العروض التي فُوّرت بفاتورة بيع — المفتاح معرّف العرض */
export function invoicedQuotationIds(sales: readonly { sourceQuotationId?: number | null }[]): Set<number> {
  const ids = new Set<number>()
  for (const sale of sales) if (sale.sourceQuotationId != null) ids.add(sale.sourceQuotationId)
  return ids
}
/* تاريخ مجرّد يُحسب بـUTC عمداً (تقويم لا لحظة) — calendarDateIso مخرجه المعتمد؛ لا قص UTC خام */
function addCalendarDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  if (![y, m, d].every(Number.isInteger)) return iso
  return calendarDateIso(new Date(Date.UTC(y, m - 1, d + days)))
}

/** خط أنابيب المناقصات: القيمة الشاملة للضريبة × احتمالية الفوز (للمقدَّمة فقط). */
export function quotationPipeline(quotes: readonly Quotation[]): { submittedCount: number; submittedMinor: Minor; expectedMinor: Minor } {
  const submitted = quotes.filter((q) => q.status === 'submitted')
  const submittedMinor = submitted.reduce((a, q) => a + quotationTotals(q.lines, q.discountPercent).grossMinor, 0)
  const expectedMinor = submitted.reduce((a, q) => a + Math.round(quotationTotals(q.lines, q.discountPercent).grossMinor * q.winProbability / 100), 0)
  return { submittedCount: submitted.length, submittedMinor, expectedMinor }
}

export function quotationTotal(lines: readonly QuotationLine[]): Minor {
  return lines.reduce((a, l) => a + Math.round(l.qty * l.unitPriceMinor), 0)
}

/** تاريخ صالح YYYY-MM-DD ليس في المستقبل */
export function isValidQuotationDate(value: unknown, today: string): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && calendarDateIso(parsed) === value && value <= today
}

export function validateQuotation(q: Pick<Quotation, 'titleAr' | 'clientName' | 'lines'> & { clientId?: number | null; date?: string; discountPercent?: number; today?: string }): string[] {
  const errors: string[] = []
  if (!q.titleAr.trim()) errors.push('عنوان العرض مطلوب')
  if (!q.clientName.trim()) errors.push('اسم العميل/الجهة مطلوب')
  /* طلب المالك (2026-10-17): عرض السعر دائماً لعميل مسجَّل في سجل العملاء —
     الربط كان اختيارياً «بلا ربط» فيضيع تتبع العرض وعميله عند الفوز والتحويل. */
  if (!q.clientId || q.clientId <= 0) errors.push('عرض السعر دائماً لعميل مسجَّل — اختر العميل من سجل العملاء')
  const meaningful = q.lines.filter((l) => l.descriptionAr.trim() && l.qty > 0)
  if (meaningful.length === 0) errors.push('بند واحد على الأقل بكمية موجبة')
  for (const l of meaningful) {
    if (!Number.isInteger(l.unitPriceMinor) || l.unitPriceMinor < 0) errors.push(`سعر بند «${l.descriptionAr}» غير صحيح`)
    if (l.discountPercent !== undefined && (!Number.isFinite(l.discountPercent) || l.discountPercent < 0 || l.discountPercent > 100)) errors.push(`خصم بند «${l.descriptionAr}» يجب أن يكون بين 0 و100٪`)
  }
  if (q.discountPercent !== undefined && (!Number.isFinite(q.discountPercent) || q.discountPercent < 0 || q.discountPercent > 100)) errors.push('خصم العرض يجب أن يكون بين 0 و100٪')
  /* تاريخ العرض قابل للإدخال (طلب المالك 2026-12-06) لكن ليس في المستقبل — كالمستندات المحاسبية */
  if (q.date !== undefined && q.today !== undefined && !isValidQuotationDate(q.date, q.today)) errors.push('تاريخ العرض غير صالح أو في المستقبل')
  return [...new Set(errors)]
}

/** انتقالات حالة العرض المسموحة — إعادة الفتح قرار صريح (طلب المالك 2026-12-06): won/lost → submitted فقط */
export const QUOTATION_TRANSITIONS: Record<QuotationStatus, QuotationStatus[]> = {
  draft: ['submitted'],
  submitted: ['won', 'lost'],
  won: ['submitted'], // بشرط ألا يكون تحوّل لمشروع — يُفحص في المستودع
  lost: ['submitted'], // بسبب إلزامي؛ lost → won مباشرة مرفوضة
}

/* ─── العُهد ─── */
// نُقلت العهد البسيطة القديمة إلى نظام «ملفات العهد» المتكامل في core/custody.ts
// (ملف لكل موظف، تعزيزات، صرف فواتير من العهدة، تسوية بعجز/فائض) — طلب المالك.

/* ═══════════════════════════════════════════════════════════════
   عمق المقاولات (مقارنة pro-acc والبرامج العالمية — طلب المالك):
   BOQ، أوامر التغيير، دفعات مقدمة، مقاولو الباطن بشهادات ومحتجزات،
   خطابات الضمان بهوامشها، عمال اليومية، وتقرير WIP.
   ═══════════════════════════════════════════════════════════════ */

/* ─── بنود الأعمال BOQ (جدول الكميات) — مستند تخطيطي بلا قيود ─── */
export interface BoqItem {
  id: number
  projectId: number
  /** ربط اختياري بقسم المشروع، لا يغيّر قيمة البند. */
  sectionId?: string | null
  code: string // ترقيم البند: 1-1، 2-3…
  nameAr?: string // اسم مختصر اختياري للبند
  notes?: string // ملاحظات البند الاختيارية
  descriptionAr: string
  unit: string // م2، م3، طن، مقطوعية…
  qty: number
  unitPriceMinor: Minor
  /** التكلفة التقديرية للوحدة — موازنة البند (مركز تكلفة) لتحليل EVM والتنبيهات */
  estCostMinor: Minor
  /** نسبة الإنجاز 0–100 — تُحدَّث مع المستخلصات لمتابعة التقدم البندي */
  progressPercent: number
  /** شريحة زيادة معتمدة لا تغير أساس البند الأصلي أو نسب مستخلصاته القديمة. */
  quantityChange?: { orderId: number; originalBoqItemId: number }
}

export function boqItemTotal(item: Pick<BoqItem, 'qty' | 'unitPriceMinor'>): Minor {
  return Math.round(item.qty * item.unitPriceMinor)
}

export function validateBoqItem(item: Pick<BoqItem, 'descriptionAr' | 'unit' | 'qty' | 'unitPriceMinor'>): string[] {
  const errors: string[] = []
  if (!item.descriptionAr.trim()) errors.push('وصف البند مطلوب')
  if (!item.unit.trim()) errors.push('وحدة القياس مطلوبة')
  if (!(item.qty > 0)) errors.push('الكمية يجب أن تكون موجبة')
  if (!Number.isInteger(item.unitPriceMinor) || item.unitPriceMinor < 0) errors.push('سعر الوحدة غير صحيح')
  return errors
}

/* ─── أوامر التغيير — تعديل معتمد على قيمة العقد (لا قيد؛ يغيّر WIP والربحية المتوقعة) ─── */
/* ─── المستخلص البندي من جدول الكميات (نمط AccFlex/دفترة — قلب محاسبة المقاولات):
   لكل بند نسبة إنجاز تراكمية جديدة؛ قيمة المستخلص الحالي =
   Σ (إجمالي البند × (النسبة الجديدة − النسبة السابقة)) — لا إعادة إدخال بنود ─── */

export interface ExtractLineInput {
  boqItemId: number
  /** النسبة التراكمية الجديدة 0–100 — يجب ألا تقل عن السابقة */
  newProgressPercent: number
}

export interface ExtractLineComputed {
  boqItemId: number
  code: string
  descriptionAr: string
  boqTotalMinor: Minor
  prevProgressPercent: number
  newProgressPercent: number
  /** قيمة الشريحة المنفذة في هذا المستخلص */
  lineValueMinor: Minor
  /** دليل الحصر؛ غيابه يعني أن البيانات القديمة لم تحفظ كمية مقاسة. */
  prevExecutedQty?: number
  newExecutedQty?: number
  previousQtyEstimated?: boolean
}

/** حساب بنود المستخلص من BOQ — يرمي عند نسبة راجعة أو فوق 100 أو بند غير موجود */
export function computeExtractLines(
  lines: readonly ExtractLineInput[],
  boqItems: readonly Pick<BoqItem, 'id' | 'code' | 'descriptionAr' | 'qty' | 'unitPriceMinor' | 'progressPercent'>[],
): { computed: ExtractLineComputed[]; grossMinor: Minor } {
  if (lines.length === 0) throw new Error('اختر بنداً واحداً على الأقل من جدول الكميات')
  const computed: ExtractLineComputed[] = []
  for (const l of lines) {
    const item = boqItems.find((b) => b.id === l.boqItemId)
    if (!item) throw new Error(`بند الكميات #${l.boqItemId} غير موجود`)
    if (!Number.isFinite(l.newProgressPercent) || l.newProgressPercent < 0 || l.newProgressPercent > 100) {
      throw new Error(`نسبة غير صالحة للبند ${item.code} — بين 0 و100`)
    }
    if (l.newProgressPercent < item.progressPercent) {
      throw new Error(`البند ${item.code}: النسبة الجديدة (${l.newProgressPercent}٪) أقل من المنفذ سابقاً (${item.progressPercent}٪) — المستخلص تراكمي لا يتراجع`)
    }
    const total = boqItemTotal(item)
    const slice = Math.round(total * (l.newProgressPercent - item.progressPercent) / 100)
    computed.push({
      boqItemId: item.id, code: item.code, descriptionAr: item.descriptionAr,
      boqTotalMinor: total,
      prevProgressPercent: item.progressPercent,
      newProgressPercent: l.newProgressPercent,
      lineValueMinor: slice,
    })
  }
  const grossMinor = computed.reduce((a, c) => a + c.lineValueMinor, 0)
  if (grossMinor <= 0) throw new Error('قيمة المستخلص صفر — لا نسب تقدم جديدة في البنود المختارة')
  return { computed, grossMinor }
}

/* ─── موازنة تكاليف المشروع بالفئات + تقرير الانحرافات (نمط AccFlex/pro-acc):
   موازنة معيارية لكل فئة (مواد/عمالة/معدات/باطن/أخرى) تقارن بالفعلي أولاً بأول ─── */

export interface ProjectBudgetLine {
  kind: CostKind
  amountMinor: Minor
}

export interface BudgetVarianceRow {
  kind: CostKind
  budgetMinor: Minor
  actualMinor: Minor
  varianceMinor: Minor // موجب = وفر، سالب = تجاوز
  usagePercent: number // الفعلي ÷ الموازنة ×100 (0 عند غياب موازنة)
  /**
   * >85٪ تحذير، >100٪ تجاوز.
   * `no-budget`: الفئة بلا موازنة مُدخلة (صفر) — قرار المالك 2026-10-21:
   * «إذا كتبت أي رقم ابدأ المقارنة، أما إذا كان صفراً فلا أريد أي إشعارات للموازنة».
   * تبقى التكلفة ظاهرة في التقرير بلا حكم تجاوز، ولا تُرفع إلى جرس التنبيهات إطلاقاً.
   */
  status: 'ok' | 'warning' | 'over' | 'no-budget'
  /** التزامات المتعهدَين (2026-12-07): أوامر شراء مؤكدة غير مستلمة + عقود باطن معتمدة لم تُعتمد شهاداتها — 0 إن لم تُمرَّر. */
  committedMinor: Minor
  /** المتاح للالتزام بعد الفعلي والملتزم = الموازنة − الفعلي − الملتزم (قد يكون سالباً عند التجاوز). */
  availableMinor: Minor
}

/* ─── التزامات المتعهدَين (Committed costs) — 2026-12-07، قرار المالك: الالتزام ينشأ بالاعتماد ───
   • أمر شراء مرتبط بمشروع، حالته sent/partial: المفتوح لكل سطر = (الكمية − المستلم) × السعر ⇒ فئة «مواد».
     المسودة ليست التزامًا (لم تُعتمد)، والمكتمل/الملغى صفر. الجزء المستلم يخرج من الالتزام ويصبح فعليًا
     بالمسار الطبيعي (إضافة للمخزون ثم صرف للمشروع أو فوترة مباشرة على 5110).
   • عقد مقاول باطن نشط: المفتوح = قيمة العقد − مجموع شهادات الاعتماد ⇒ فئة «مقاولون». الشهادة تحوّل
     الالتزام إلى فعلي بقيد 5110 عند اعتمادها.
   القراءة فقط — لا قيد؛ تُعرض في الموازنة كأعمدة «ملتزم» و«المتاح» وتحرس الاعتمادات الجديدة. */
/** اعتماد التزام (أمر شراء/عقد باطن) يستهلك فوق موازنة فئته — يُطلب تأكيد صريح، لا قصّّ ولا تجاهل. */
export class CommitmentOverBudgetError extends Error {
  label: string
  kind: CostKind
  consumedMinor: Minor
  budgetMinor: Minor
  constructor(label: string, kind: CostKind, consumedMinor: Minor, budgetMinor: Minor) {
    super(`اعتماد ${label} يرفع استهلاك فئة «${COST_KIND_LABELS[kind].nameAr}» فوق موازنتها — الفعلي والملتزم بعد الاعتماد ${consumedMinor} والموازنة ${budgetMinor}؛ أكد الالتزام فوق الموازنة أو عاين الموازنة`)
    this.name = 'CommitmentOverBudgetError'
    this.label = label; this.kind = kind; this.consumedMinor = consumedMinor; this.budgetMinor = budgetMinor
  }
}

export interface CommitmentSource {
  id: number
  number: string
  label: string
  kind: CostKind
  openMinor: Minor
  totalMinor: Minor
}
export interface ProjectCommitments {
  rows: Record<CostKind, Minor>
  totalMinor: Minor
  purchaseOrdersMinor: Minor
  subcontractsMinor: Minor
  sources: CommitmentSource[]
}
const COMMITMENT_KINDS: CostKind[] = ['materials', 'labor', 'equipment', 'subcontract', 'other']

export function projectCommitments(input: {
  purchaseOrders: readonly { id: number; orderNumber: string; status: string; projectId?: number | null; supplierName?: string; lines: readonly { nameAr: string; qty: number; receivedQty?: number; unitPriceMinor: Minor }[] }[]
  subcontracts: readonly { id: number; contractNumber: string; status: string; projectId: number; contractorName: string; scopeAr: string; contractValueMinor: Minor }[]
  certificates: readonly { contractId: number; amountMinor: Minor }[]
  projectId: number
}): ProjectCommitments {
  const rows = Object.fromEntries(COMMITMENT_KINDS.map((kind) => [kind, 0])) as Record<CostKind, Minor>
  const sources: CommitmentSource[] = []
  for (const order of input.purchaseOrders) {
    if (order.projectId !== input.projectId || (order.status !== 'sent' && order.status !== 'partial')) continue
    let open = 0, total = 0
    for (const line of order.lines) {
      const lineTotal = addMinor(0, Math.round(line.qty * line.unitPriceMinor))
      const openQty = Math.max(0, Math.round((line.qty - (line.receivedQty ?? 0)) * 1000) / 1000)
      open = addMinor(open, Math.round(openQty * line.unitPriceMinor)); total = addMinor(total, lineTotal)
    }
    if (open <= 0) continue
    rows.materials = addMinor(rows.materials, open)
    sources.push({ id: order.id, number: order.orderNumber, label: `أمر شراء — ${order.supplierName ?? ''}`.trim(), kind: 'materials', openMinor: open, totalMinor: total })
  }
  const certifiedByContract = new Map<number, Minor>()
  for (const cert of input.certificates) certifiedByContract.set(cert.contractId, addMinor(certifiedByContract.get(cert.contractId) ?? 0, cert.amountMinor))
  for (const sc of input.subcontracts) {
    if (sc.projectId !== input.projectId || sc.status !== 'active') continue
    const open = Math.max(0, addMinor(sc.contractValueMinor, -(certifiedByContract.get(sc.id) ?? 0)))
    if (open <= 0) continue
    rows.subcontract = addMinor(rows.subcontract, open)
    sources.push({ id: sc.id, number: sc.contractNumber, label: `مقاول باطن — ${sc.contractorName}${sc.scopeAr ? ` (${sc.scopeAr})` : ''}`, kind: 'subcontract', openMinor: open, totalMinor: sc.contractValueMinor })
  }
  const purchaseOrdersMinor = rows.materials, subcontractsMinor = rows.subcontract
  const totalMinor = COMMITMENT_KINDS.reduce((a, kind) => addMinor(a, rows[kind]), 0)
  return { rows, totalMinor, purchaseOrdersMinor, subcontractsMinor, sources: sources.sort((a, b) => a.number.localeCompare(b.number, 'en')) }
}

export function budgetVarianceReport(
  budgets: readonly ProjectBudgetLine[],
  costs: readonly { kind: CostKind; amountMinor: Minor }[],
  commitments?: readonly { kind: CostKind; amountMinor: Minor }[],
): { rows: BudgetVarianceRow[]; totalBudgetMinor: Minor; totalActualMinor: Minor; totalCommittedMinor: Minor } {
  const kinds: CostKind[] = ['materials', 'labor', 'equipment', 'subcontract', 'other']
  const rows: BudgetVarianceRow[] = []
  try {
    if (budgets.some(b => !kinds.includes(b.kind) || !Number.isSafeInteger(b.amountMinor) || b.amountMinor < 0) || costs.some(c => !kinds.includes(c.kind) || !Number.isSafeInteger(c.amountMinor))) throw new Error('بند غير صالح')
    for (const kind of kinds) {
      const budget = budgets.filter((b) => b.kind === kind).reduce((a, b) => addMinor(a, b.amountMinor), 0)
      const actual = costs.filter((c) => c.kind === kind).reduce((a, c) => addMinor(a, c.amountMinor), 0)
      const committed = (commitments ?? []).filter((c) => c.kind === kind).reduce((a, c) => addMinor(a, c.amountMinor), 0)
      if (budget === 0 && actual === 0 && committed === 0) continue
      // الاستهلاك والحالة يحسبان على الفعلي + الملتزم: الالتزام يستهلك من الموازنة لحظة اعتماده
      const consumed = addMinor(actual, committed)
      const usage = budget > 0 ? Math.round((consumed / budget) * 100) : 0
      rows.push({
        kind, budgetMinor: budget, actualMinor: actual,
        varianceMinor: addMinor(budget, -actual),
        usagePercent: usage,
        // بلا موازنة موجبة لا مقارنة ولا إشعار، وفق قرار المالك.
        status: budget <= 0 ? 'no-budget' : consumed > budget ? 'over' : usage >= 85 ? 'warning' : 'ok',
        committedMinor: committed,
        availableMinor: addMinor(addMinor(budget, -actual), -committed),
      })
    }
    const totalBudgetMinor = rows.reduce((a, r) => addMinor(a, r.budgetMinor), 0)
    const totalActualMinor = rows.reduce((a, r) => addMinor(a, r.actualMinor), 0)
    const totalCommittedMinor = rows.reduce((a, r) => addMinor(a, r.committedMinor), 0)
    addMinor(totalBudgetMinor, -totalActualMinor) // يستخدم الإجمالي في الواجهة لحساب الانحراف.
    return { rows, totalBudgetMinor, totalActualMinor, totalCommittedMinor }
  } catch { throw new FinancialDataReviewError('موازنة المشروع', 'المبالغ أو المجاميع غير صالحة') }
}

export type ChangeOrderStatus = 'draft' | 'approved' | 'invoiced' | 'rejected'

export interface ChangeOrder {
  id: number
  projectId: number
  number: string // CO-0001
  titleAr: string
  /** موجب = أعمال إضافية، سالب = تخفيض نطاق */
  amountMinor: Minor
  /** زيادة كمية بسعر البند الأصلي؛ الأساس لقفل المسودة، والبند الجديد يُنشأ عند الاعتماد فقط. */
  quantityChange?: { originalBoqItemId: number; qty: number; originalQty: number; unitPriceMinor: number; unit: string; generatedBoqItemId?: number }
  /**
   * أمر سقف (1.0.79 — قرار المالك المُفوَّض): تعديل السقف التعاقدي لعقد «تكلفة + هامش» بعد
   * الاستخلص. المبلغ صفر (قيمة العقد التقديرية لا تتغير)؛ يُطبَّق السقف الجديد على المشروع
   * عند **الاعتماد** فقط — المسودة لا تؤثر، و`fromMinor` يثبت السقف وقت الإنشاء ليرفض الأمر المتقادم.
   */
  ceilingChange?: { fromMinor: number | null; toMinor: number }
  status: ChangeOrderStatus
  /** تاريخ المستند الذي أدخله المستخدم، وليس وقت الإنشاء أو الاعتماد. */
  date: string
  /** غير متوفر في الأوامر القديمة؛ لا يُخمَّن من تاريخ المستند. */
  createdAt?: string
  approvedAt: string | null
}

export const CHANGE_ORDER_STATUS_LABELS: Record<ChangeOrderStatus, { nameAr: string; icon: string }> = {
  draft: { nameAr: 'مسودة', icon: '📝' },
  approved: { nameAr: 'معتمد', icon: '✅' },
  invoiced: { nameAr: 'مُستخلَص (فُوتر)', icon: '🧾' },
  rejected: { nameAr: 'مرفوض', icon: '❌' },
}

/** قيمة العقد الفعلية = الأصلية + أوامر التغيير المعتمدة فقط */
export function effectiveContractValue(baseMinor: Minor, orders: readonly ChangeOrder[]): Minor {
  // «مُستخلَص» = معتمد سبق فوترته — يبقى ضمن قيمة العقد الفعلية
  return baseMinor + orders.filter((o) => o.status === 'approved' || o.status === 'invoiced').reduce((a, o) => a + o.amountMinor, 0)
}

/* ─── الحساب الختامي (Final Account) — سد فجوة «الحساب الختامي كوثيقة» 2026-12-07 ───
   يجيب عمّا يسأله المقاول والعميل عند الإقفال: ما قيمة العقد النهائية بأوامر التغيير،
   وما الذي نُفِّذ فعلًا، وما الذي لم يُنفَّذ (نقص الكميات) أو تجاوز العقد (زيادة
   بلا أمر تغيير)، وكم المحتجز القائم، وكم بقي من الدفعات المقدمة. **قراءة فقط** —
   لا قيد ولا تعديل؛ الأرقام من المستخلصات الصافية (بعد الإشعارات الدائنة). */
export interface ProjectFinalAccount {
  contractOriginalMinor: Minor
  /** صافي أوامر التغيير المعتمدة/المستخلصة (قد يكون سالباً لتخفيض نطاق). */
  changeOrdersMinor: Minor
  contractEffectiveMinor: Minor
  /** صافي الأعمال المستخلصة بعد الإشعارات الدائنة — كما في projectProfit. */
  executedNetMinor: Minor
  /** نسبة المنفَّذ من العقد الفعلي (منزلة عشرية واحدة، بلا سقف 100). */
  executedPercent: number
  /** max(0, الفعلي − المنفَّذ): أعمال في العقد لم تُنفَّذ — «نقص الكميات» في الحساب الختامي. */
  unexecutedMinor: Minor
  /** max(0, المنفَّذ − الفعلي): منفَّذ فوق العقد الفعلي — يتطلب أمر تغيير أو مراجعة. */
  overExecutedMinor: Minor
  retentionHeldMinor: Minor
  retentionReleasedMinor: Minor
  advancesRemainingMinor: Minor
  /** balanced = المنفَّذ يطابق الفعلي · over_executed = فوق الفعلي · under_executed = دون الفعلي · not_started = لا مستخلصات */
  status: 'not_started' | 'balanced' | 'over_executed' | 'under_executed'
}

export function finalAccountStatement(input: {
  contractOriginalMinor: Minor
  contractEffectiveMinor: Minor
  executedNetMinor: Minor
  retentionHeldMinor: Minor
  retentionReleasedMinor: Minor
  advancesRemainingMinor: Minor
}): ProjectFinalAccount {
  const { contractOriginalMinor: original, contractEffectiveMinor: effective, executedNetMinor: executed } = input
  const unexecutedMinor = Math.max(0, effective - executed)
  const overExecutedMinor = Math.max(0, executed - effective)
  const status: ProjectFinalAccount['status'] =
    executed === 0 && unexecutedMinor > 0 ? 'not_started'
    : overExecutedMinor > 0 ? 'over_executed'
    : unexecutedMinor === 0 ? 'balanced'
    : 'under_executed'
  return {
    ...input,
    changeOrdersMinor: effective - original,
    executedPercent: effective > 0 ? Math.round((executed / effective) * 1000) / 10 : 0,
    unexecutedMinor,
    overExecutedMinor,
    status,
  }
}

export const FINAL_ACCOUNT_STATUS_LABELS: Record<ProjectFinalAccount['status'], string> = {
  not_started: 'لم يُستخلص بعد',
  balanced: 'مطابق للعقد الفعلي',
  over_executed: 'منفَّذ فوق العقد الفعلي — يلزم أمر تغيير',
  under_executed: 'منفَّذ دون العقد الفعلي (أعمال غير منفَّذة)',
}

/* ─── حارس فوترة المشاريع — النموذج (أ) المعتمد من المالك (2026-10-22) ───
   المستخلص هو الأصل المالي (4107/1104/1105/2102). فاتورة بيع المشروع إما:
   • «توثيق» مقابل مستخلصات: مستند ضريبي لمبالغ سبق الاعتراف بها وإقرار
     ضريبتها — سقفها ما استُخلص ولم يُوثَّق بعد، ولا تدخل سقف العقد ثانية.
   • «إضافية»: فوترة كاملة جديدة تحت سقف موحد بصافي الأعمال قبل الضريبة:
     مستخلصات + إضافيات ≤ قيمة العقد الفعلية بأوامر التغيير المعتمدة.
   الفواتير التاريخية بلا طبيعة مسجلة تُحسب «إضافية» لأنها رُحّلت كاملة
   فعلاً، ومرتجعات كل فاتورة تُخصم منها قبل أي حساب. */

export type ProjectBillingNature = 'documentation' | 'extra'

export interface ProjectBillingGuard {
  /** قيمة العقد الفعلية صافية (أصلية + أوامر تغيير معتمدة) */
  effectiveContractNetMinor: Minor
  /** صافي أعمال المستخلصات بعد مرتجعات الخدمة */
  extractedNetMinor: Minor
  extractedVatMinor: Minor
  /** صافي فواتير المشروع الإضافية (والتاريخية بلا طبيعة) بعد مرتجعاتها */
  extraInvoicedNetMinor: Minor
  /** إجمالي المفوتَر بصافي الأعمال (مستخلصات + إضافيات) */
  billedNetMinor: Minor
  /** ما وُثّق بفواتير توثيق حتى الآن (شامل الضريبة، بعد مرتجعاتها) */
  documentedGrossMinor: Minor
  /** المتاح الآن لفاتورة إضافية جديدة بصافي الأعمال — لا يقل عن صفر */
  extraRoomNetMinor: Minor
  /** المتاح الآن لتوثيق جديد شامل الضريبة (مستخلَص لم يُوثَّق) — لا يقل عن صفر */
  availableToDocumentGrossMinor: Minor
}

export interface ProjectDocumentationInvoice {
  id: number
  projectBilling?: ProjectBillingNature
  extractIds?: readonly number[]
  totals: { totalMinor: Minor }
}

export interface ProjectDocumentationReturn {
  saleId: number
  totals: { totalMinor: Minor }
}

/** Remaining documentation capacity per extract, after prior document invoices and returns. */
export function remainingDocumentableByExtract(
  extracts: readonly { id: number; totals: { grossMinor: Minor; vatMinor: Minor }; refundedMinor?: Minor; quantityCreditVersion?: number; refunds?: readonly { retentionMinor?: number }[] }[],
  invoices: readonly ProjectDocumentationInvoice[],
  returns: readonly ProjectDocumentationReturn[] = [],
): Map<number, Minor> {
  const ordered = [...extracts].sort((a, b) => a.id - b.id)
  const remaining = new Map(ordered.map((extract) => [
    extract.id,
    Math.max(0, extract.totals.grossMinor + extract.totals.vatMinor - (extract.refundedMinor ?? 0) - creditedProjectRetention(extract)),
  ]))
  const returnedByInvoice = new Map<number, number>()
  for (const ret of returns) returnedByInvoice.set(ret.saleId, (returnedByInvoice.get(ret.saleId) ?? 0) + ret.totals.totalMinor)

  for (const invoice of invoices.filter((row) => row.projectBilling === 'documentation').slice().sort((a, b) => a.id - b.id)) {
    let unallocated = Math.max(0, invoice.totals.totalMinor - (returnedByInvoice.get(invoice.id) ?? 0))
    const selected = [...new Set(invoice.extractIds ?? [])]
    for (const id of selected) {
      if (unallocated <= 0) break
      const room = remaining.get(id) ?? 0
      const applied = Math.min(room, unallocated)
      remaining.set(id, room - applied)
      unallocated -= applied
    }
    // Legacy documents without links, or historically oversized links, are
    // deterministically reconciled against oldest extracts as the UI displays.
    for (const extract of ordered) {
      if (unallocated <= 0) break
      const room = remaining.get(extract.id) ?? 0
      const applied = Math.min(room, unallocated)
      remaining.set(extract.id, room - applied)
      unallocated -= applied
    }
  }
  return remaining
}

export function computeProjectBillingGuard(input: {
  contractValueMinor: Minor
  changeOrders: readonly ChangeOrder[]
  extracts: readonly { totals: ExtractTotals; refundedMinor?: number; refundedTaxMinor?: number; quantityCreditVersion?: number; refunds?: readonly { retentionMinor?: number }[] }[]
  saleInvoices: readonly { id: number; projectBilling?: ProjectBillingNature; totals: { totalMinor: Minor; taxMinor: Minor } }[]
  saleReturns?: readonly { saleId: number; totals: { totalMinor: Minor; taxMinor: Minor } }[]
}): ProjectBillingGuard {
  const effectiveContractNetMinor = effectiveContractValue(input.contractValueMinor, input.changeOrders)
  let extractedNetMinor = 0
  let extractedVatMinor = 0
  let documentableGrossMinor = 0
  for (const e of input.extracts) {
    const retained = creditedProjectRetention(e)
    const refundedNet = Math.max(0, (e.refundedMinor ?? 0) - (e.refundedTaxMinor ?? 0) + retained)
    extractedNetMinor += Math.max(0, e.totals.grossMinor - refundedNet)
    extractedVatMinor += Math.max(0, e.totals.vatMinor - (e.refundedTaxMinor ?? 0))
    documentableGrossMinor += Math.max(0, e.totals.grossMinor + e.totals.vatMinor - (e.refundedMinor ?? 0) - retained)
  }
  const returnedByInvoice = new Map<number, { total: number; tax: number }>()
  for (const r of input.saleReturns ?? []) {
    const prev = returnedByInvoice.get(r.saleId) ?? { total: 0, tax: 0 }
    returnedByInvoice.set(r.saleId, { total: prev.total + r.totals.totalMinor, tax: prev.tax + r.totals.taxMinor })
  }
  let extraInvoicedNetMinor = 0
  let documentedGrossMinor = 0
  for (const inv of input.saleInvoices) {
    const ret = returnedByInvoice.get(inv.id) ?? { total: 0, tax: 0 }
    if (inv.projectBilling === 'documentation') {
      documentedGrossMinor += Math.max(0, inv.totals.totalMinor - ret.total)
    } else {
      extraInvoicedNetMinor += Math.max(0, (inv.totals.totalMinor - inv.totals.taxMinor) - (ret.total - ret.tax))
    }
  }
  const billedNetMinor = extractedNetMinor + extraInvoicedNetMinor
  return {
    effectiveContractNetMinor,
    extractedNetMinor,
    extractedVatMinor,
    extraInvoicedNetMinor,
    billedNetMinor,
    documentedGrossMinor,
    extraRoomNetMinor: Math.max(0, effectiveContractNetMinor - billedNetMinor),
    availableToDocumentGrossMinor: Math.max(0, documentableGrossMinor - documentedGrossMinor),
  }
}

/* ─── الدفعات المقدمة من العملاء — التزام 2109 يُسترد تدريجياً من المستخلصات ─── */
/* بناء القيود (قبض الدفعة بخريطتها الضريبية، مستخلص يسترد دفعة، رد دفعة) في
   projectAdvanceTax.ts: buildClientAdvanceTaxEntry / buildExtractEntryWithAdvanceTax /
   buildAdvanceRefundEntry — بلا واقعة ضريبية تنتج القيد القديم نفسه. */

/* ─── مقاولو الباطن: عقد ← شهادات (مستخلصات باطن) بمحتجز ← دفعات ← إفراج ─── */
export type SubContractStatus = 'active' | 'completed' | 'cancelled'

export interface SubContract {
  id: number
  projectId: number
  contractNumber: string // SC-0001
  contractorName: string
  /** ربط اختياري بسجل مورد — يوحّد كشوف الحساب (أمر التعديل: تكامل الموردين) */
  supplierId: number | null
  scopeAr: string // نطاق الأعمال: حفر، حدادة، تشطيبات…
  contractValueMinor: Minor
  retentionPercent: number // محتجز يُخصم من كل شهادة
  /** نسبة ضريبة الاستقطاع من كل شهادة (0 = بلا) → 2112 */
  taxWithholdPercent: number
  /** نسبة خصم الدفعة المقدمة تلقائياً من كل شهادة (نمط AccFlex — 0 = خصم يدوي) */
  advanceRecoveryPercent: number
  /** نسبة الإنجاز التراكمية المعتمدة بالشهادات 0–100 (تُحدَّث تلقائياً) */
  progressPercent: number
  /** بنود BOQ المسندة لهذا المقاول (إسناد إداري لمتابعة النطاق) */
  boqItemIds: number[]
  status: SubContractStatus
  startDate: string
}

/** دفعة مقدمة لمقاول باطن — أصل (1111) يُسترد من الشهادات */
export interface SubAdvance {
  id: number
  contractId: number
  date: string
  amountMinor: Minor
  recoveredMinor: Minor
  journalEntryId: number
}

/** قيد صرف دفعة مقدمة لمقاول باطن: 1111 مدين ← خزينة دائن */
export function buildSubAdvanceEntry(amountMinor: Minor, treasury: string, label: string): JournalLine[] {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new Error('قيمة الدفعة المقدمة يجب أن تكون موجبة')
  const lines: JournalLine[] = [
    { accountCode: '1111', debit: amountMinor, credit: 0, note: `دفعة مقدمة ${label}` },
    { accountCode: treasury, debit: 0, credit: amountMinor, note: 'المنصرف' },
  ]
  assertBalanced(lines)
  return lines
}

/** شهادة أعمال مقاول باطن (مستخلص باطن) */
export interface SubCertificate {
  id: number
  contractId: number
  number: number // متسلسل داخل العقد
  date: string
  descriptionAr: string
  amountMinor: Minor // قيمة الأعمال المعتمدة
  retentionMinor: Minor // المحتجز منها
  /** ضريبة الاستقطاع المخصومة → التزام 2112 حتى توريدها */
  taxWithholdMinor: Minor
  /** المسترد من الدفعات المقدمة (يطفئ 1111) */
  advanceRecoveryMinor: Minor
  netMinor: Minor // الصافي المستحق للمقاول بعد كل الاستقطاعات
  journalEntryId: number
}

/** دفعة لمقاول باطن (سداد من مستحقاته 2101) */
export interface SubPayment {
  id: number
  contractId: number
  date: string
  amountMinor: Minor
  kind: 'payment' | 'retention_release'
  journalEntryId: number
}

export function validateSubContract(c: Pick<SubContract, 'contractorName' | 'scopeAr' | 'contractValueMinor' | 'retentionPercent'>): string[] {
  const errors: string[] = []
  if (!c.contractorName.trim()) errors.push('اسم مقاول الباطن مطلوب')
  if (!c.scopeAr.trim()) errors.push('نطاق الأعمال مطلوب')
  if (!Number.isInteger(c.contractValueMinor) || c.contractValueMinor <= 0) errors.push('قيمة العقد يجب أن تكون موجبة')
  if (c.retentionPercent < 0 || c.retentionPercent > 20) errors.push('نسبة المحتجز بين 0 و20٪')
  return errors
}

/**
 * قيد شهادة مقاول باطن:
 *   من ح/ 5110 تكاليف مشروعات (كامل قيمة الأعمال)
 *     إلى ح/ 2101 الموردون (الصافي) + 2108 محتجزات الباطن (المحتجز)
 * التكلفة تُعترف كاملة فور اعتماد الأعمال — والمحتجز التزام مؤجل لا خصم من التكلفة.
 */
export function buildSubCertificateEntry(
  amountMinor: Minor, retentionMinor: Minor, taxWithholdMinor: Minor, advanceRecoveryMinor: Minor, label: string,
): JournalLine[] {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new Error('قيمة الشهادة يجب أن تكون موجبة')
  if (!Number.isInteger(retentionMinor) || retentionMinor < 0) throw new Error('المحتجز غير صحيح')
  if (!Number.isInteger(taxWithholdMinor) || taxWithholdMinor < 0) throw new Error('ضريبة الاستقطاع غير صحيحة')
  if (!Number.isInteger(advanceRecoveryMinor) || advanceRecoveryMinor < 0) throw new Error('استرداد الدفعة المقدمة غير صحيح')
  const net = amountMinor - retentionMinor - taxWithholdMinor - advanceRecoveryMinor
  if (net < 0) throw new Error('الاستقطاعات تتجاوز قيمة الشهادة')
  const lines: JournalLine[] = [
    { accountCode: '5110', debit: amountMinor, credit: 0, note: `شهادة أعمال ${label}` },
  ]
  if (net > 0) lines.push({ accountCode: '2101', debit: 0, credit: net, note: 'صافي مستحق مقاول الباطن' })
  if (retentionMinor > 0) lines.push({ accountCode: '2108', debit: 0, credit: retentionMinor, note: 'محتجز ضمان أعمال الباطن' })
  if (taxWithholdMinor > 0) lines.push({ accountCode: '2112', debit: 0, credit: taxWithholdMinor, note: 'ضريبة استقطاع مستحقة' })
  if (advanceRecoveryMinor > 0) lines.push({ accountCode: '1111', debit: 0, credit: advanceRecoveryMinor, note: 'استرداد دفعة مقدمة' })
  assertBalanced(lines)
  return lines
}

/** قيد دفعة لمقاول باطن: 2101 مدين ← نقدية دائن */
export function buildSubPaymentEntry(amountMinor: Minor, treasury: string, label: string): JournalLine[] {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new Error('قيمة الدفعة يجب أن تكون موجبة')
  const lines: JournalLine[] = [
    { accountCode: '2101', debit: amountMinor, credit: 0, note: `دفعة ${label}` },
    { accountCode: treasury, debit: 0, credit: amountMinor, note: 'المنصرف' },
  ]
  assertBalanced(lines)
  return lines
}

/** قيد إفراج محتجزات الباطن بعد استلام أعماله نهائياً: 2108 مدين ← نقدية دائن */
export function buildSubRetentionReleaseEntry(amountMinor: Minor, treasury: string, label: string): JournalLine[] {
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new Error('لا محتجزات للإفراج عنها')
  const lines: JournalLine[] = [
    { accountCode: '2108', debit: amountMinor, credit: 0, note: `إفراج محتجزات ${label}` },
    { accountCode: treasury, debit: 0, credit: amountMinor, note: 'المنصرف' },
  ]
  assertBalanced(lines)
  return lines
}

/* ─── مهام المشروع (جدول زمني/جانت مبسط — نمط pro-acc project_tasks) ─── */
export type ProjectTaskStatus = 'pending' | 'in_progress' | 'done'

export interface ProjectTask {
  id: number
  projectId: number
  nameAr: string
  startDate: string // ISO
  endDate: string // ISO
  progressPercent: number // 0–100
  status: ProjectTaskStatus
  /** ربط اختياري ببند BOQ لمزامنة النسبة */
  boqItemId: number | null
}

export const PROJECT_TASK_STATUS_LABELS: Record<ProjectTaskStatus, { nameAr: string; icon: string }> = {
  pending: { nameAr: 'لم تبدأ', icon: '⏳' },
  in_progress: { nameAr: 'جارية', icon: '🔨' },
  done: { nameAr: 'منجزة', icon: '✅' },
}

export function validateProjectTask(t: Pick<ProjectTask, 'nameAr' | 'startDate' | 'endDate' | 'progressPercent'>): string[] {
  const errors: string[] = []
  if (!t.nameAr.trim()) errors.push('اسم المهمة مطلوب')
  if (!t.startDate) errors.push('تاريخ البداية مطلوب')
  if (!t.endDate) errors.push('تاريخ النهاية مطلوب')
  if (t.startDate && t.endDate && t.endDate < t.startDate) errors.push('النهاية لا تسبق البداية')
  if (!Number.isFinite(t.progressPercent) || t.progressPercent < 0 || t.progressPercent > 100) errors.push('نسبة الإنجاز بين 0 و100')
  return errors
}

/* ─── خطابات الضمان البنكية — أصل مجمّد (الهامش) + مصاريف إصدار ─── */
export type BondType = 'bid' | 'performance' | 'advance_payment' | 'retention_release' | 'warranty' | 'insurance' | 'other'
export type BondStatus = 'active' | 'released' | 'forfeited'

export const BOND_TYPE_LABELS: Record<BondType, string> = {
  bid: 'ابتدائي (دخول عطاء)',
  performance: 'نهائي (حسن تنفيذ)',
  advance_payment: 'دفعة مقدمة',
  retention_release: 'بديل محتجزات',
  warranty: 'ضمان صيانة (فترة الضمان)',
  insurance: 'تأمين',
  other: 'أخرى',
}

export interface Bond {
  id: number
  projectId: number | null
  bondNumber: string
  type: BondType
  beneficiary: string // الجهة المستفيدة
  amountMinor: Minor // قيمة الخطاب
  marginMinor: Minor // الهامش المحجوز بالبنك (غطاء نقدي)
  feesMinor: Minor // مصاريف ورسوم الإصدار
  bank: string // حساب البنك المحجوز منه
  issueDate: string
  expiryDate: string
  status: BondStatus
  issueEntryId: number
  settleEntryId: number | null
}

export function validateBond(b: Pick<Bond, 'bondNumber' | 'beneficiary' | 'amountMinor' | 'marginMinor' | 'feesMinor' | 'expiryDate'>): string[] {
  const errors: string[] = []
  if (!b.bondNumber.trim()) errors.push('رقم الخطاب مطلوب')
  if (!b.beneficiary.trim()) errors.push('الجهة المستفيدة مطلوبة')
  if (!Number.isInteger(b.amountMinor) || b.amountMinor <= 0) errors.push('قيمة الخطاب يجب أن تكون موجبة')
  if (!Number.isInteger(b.marginMinor) || b.marginMinor < 0) errors.push('الهامش لا يكون سالباً')
  if (b.marginMinor > b.amountMinor) errors.push('الهامش لا يتجاوز قيمة الخطاب')
  if (!Number.isInteger(b.feesMinor) || b.feesMinor < 0) errors.push('المصاريف لا تكون سالبة')
  if (!b.expiryDate) errors.push('تاريخ الانتهاء مطلوب')
  return errors
}

/**
 * قيد إصدار خطاب ضمان: الهامش نقدية مجمدة (أصل 1109) والمصاريف مصروف فوري:
 *   من ح/ 1109 هوامش الخطابات + 5108 مصروفات ← إلى ح/ البنك
 * قيمة الخطاب نفسها التزام محتمل (contingent) — لا تُقيَّد إلا عند المصادرة.
 */
export function buildBondIssueEntry(marginMinor: Minor, feesMinor: Minor, bank: string, label: string): JournalLine[] {
  if (marginMinor + feesMinor <= 0) throw new Error('لا هامش ولا مصاريف — لا حاجة لقيد')
  const lines: JournalLine[] = []
  if (marginMinor > 0) lines.push({ accountCode: '1109', debit: marginMinor, credit: 0, note: `هامش خطاب ${label}` })
  if (feesMinor > 0) lines.push({ accountCode: '5108', debit: feesMinor, credit: 0, note: 'مصاريف إصدار الخطاب' })
  lines.push({ accountCode: bank, debit: 0, credit: marginMinor + feesMinor, note: 'المحجوز من البنك' })
  assertBalanced(lines)
  return lines
}

/** قيد رد الخطاب (انتهى الغرض): البنك مدين ← 1109 دائن — الهامش يعود حراً */
export function buildBondReleaseEntry(marginMinor: Minor, bank: string, label: string): JournalLine[] {
  if (!Number.isInteger(marginMinor) || marginMinor <= 0) throw new Error('لا هامش لهذا الخطاب')
  const lines: JournalLine[] = [
    { accountCode: bank, debit: marginMinor, credit: 0, note: `رد هامش خطاب ${label}` },
    { accountCode: '1109', debit: 0, credit: marginMinor, note: 'تحرير الهامش' },
  ]
  assertBalanced(lines)
  return lines
}

/** قيد مصادرة الخطاب (سال الضمان): الهامش يتحول خسارة 5108 */
export function buildBondForfeitEntry(marginMinor: Minor, label: string): JournalLine[] {
  if (!Number.isInteger(marginMinor) || marginMinor <= 0) throw new Error('لا هامش لهذا الخطاب')
  const lines: JournalLine[] = [
    { accountCode: '5108', debit: marginMinor, credit: 0, note: `مصادرة خطاب ${label}` },
    { accountCode: '1109', debit: 0, credit: marginMinor, note: 'الهامش المصادر' },
  ]
  assertBalanced(lines)
  return lines
}

/* ─── عمال اليومية — سجل يومي على المشروع وتسوية دورية من الخزينة ─── */
export interface DailyWorker {
  id: number
  nameAr: string
  phone: string
  dailyWageMinor: Minor
  active: boolean
}

export interface DailyWorkRecord {
  id: number
  workerId: number
  projectId: number | null // null = عمالة تشغيل عام (لا مشروع) — تُرحَّل مصروفاً عمومياً 5108
  date: string
  days: number // يوم أو نصف يوم (0.5)
  wageMinor: Minor // أجر هذا السجل = days × اليومية (قابل للتعديل)
  notes?: string // بيان العمل، اختياري للسجلات السابقة
  settled: boolean
  settlementId: number | null
  payments?: { entryId: number; amountMinor: Minor }[] // تخصيصات الدفعات؛ السجل القديم المسدد بلا تخصيصات يبقى مسدداً
}

/** قيد تسوية أجور يومية على مشروع: 5110 مدين ← نقدية دائن */
export function buildDailyWorkSettlementEntry(projectTotalMinor: Minor, overheadTotalMinor: Minor, treasury: string, label: string): JournalLine[] {
  if (!Number.isInteger(projectTotalMinor) || projectTotalMinor < 0) throw new Error('أجور المشاريع غير صحيحة')
  if (!Number.isInteger(overheadTotalMinor) || overheadTotalMinor < 0) throw new Error('أجور التشغيل العام غير صحيحة')
  const total = projectTotalMinor + overheadTotalMinor
  if (total <= 0) throw new Error('لا أجور غير مسددة')
  const lines: JournalLine[] = []
  // سجلات مربوطة بمشروع → تكاليف مشروعات؛ بدون مشروع → مصروف تشغيل عام (أمر التعديل)
  if (projectTotalMinor > 0) lines.push({ accountCode: '5110', debit: projectTotalMinor, credit: 0, note: `أجور يومية مشاريع ${label}` })
  if (overheadTotalMinor > 0) lines.push({ accountCode: '5108', debit: overheadTotalMinor, credit: 0, note: `أجور يومية تشغيل عام ${label}` })
  lines.push({ accountCode: treasury, debit: 0, credit: total, note: 'المنصرف' })
  assertBalanced(lines)
  return lines
}

/* ─── WIP: الأعمال تحت التنفيذ — نسبة الإنجاز والفوترة الزائدة/الناقصة ─── */
export interface WipInput {
  /** قيمة العقد الفعلية (بعد أوامر التغيير المعتمدة) */
  contractMinor: Minor
  /** الموازنة التقديرية للتكاليف (0 = استخدم قيمة العقد كأساس للنسبة) */
  budgetCostMinor: Minor
  /** التكاليف الفعلية حتى الآن */
  costsIncurredMinor: Minor
  /** إجمالي المستخلصات (المفوتر) حتى الآن */
  billedMinor: Minor
}

export interface WipResult {
  /** نسبة الإنجاز 0–1 بطريقة التكلفة إلى التكلفة (cost-to-cost) */
  percentComplete: number
  /** الإيراد المكتسب = العقد × نسبة الإنجاز */
  earnedRevenueMinor: Minor
  /** موجب = فوترة ناقصة (لك أعمال لم تفوترها)، سالب = فوترة زائدة */
  underBillingMinor: Minor
  /** التكلفة المتبقية المتوقعة للإكمال */
  costToCompleteMinor: Minor
  status: 'on_track' | 'over_billed' | 'under_billed'
}

export function computeWip(input: WipInput): WipResult {
  const base = input.budgetCostMinor > 0 ? input.budgetCostMinor : input.contractMinor
  const percent = base > 0 ? Math.min(1, Math.max(0, input.costsIncurredMinor / base)) : 0
  const earned = Math.round(input.contractMinor * percent)
  const underBilling = earned - input.billedMinor
  return {
    percentComplete: percent,
    earnedRevenueMinor: earned,
    underBillingMinor: underBilling,
    costToCompleteMinor: Math.max(0, base - input.costsIncurredMinor),
    status: underBilling > 0 ? 'under_billed' : underBilling < 0 ? 'over_billed' : 'on_track',
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
 * §102 (مراجعة المالك — مركز تقارير المقاولات): بطاقة **العميل** الخالصة —
 * العميل هو المحور لا المشروع: كل مشاريعه ومستخلصاته ومحتجزه ودفعاته المقدمة
 * وما فُتح من مستخلصاته الآجلة ومحصَّلها — بنفس نمط projectReportCard
 * (نواة خالصة قابلة للفحص ببوابة).
 * ═══════════════════════════════════════════════════════════════════════════ */

/** تجميعة مشروع واحد من منظور العميل — تُبنى في الصفحة من projectReportCard ودفتر التوزيع */
export interface ClientProjectRow {
  projectId: number
  projectName: string
  projectCode: string
  status: ProjectStatus
  contractEffectiveMinor: Minor
  extractedMinor: Minor
  retentionHeldMinor: Minor
  advancesRemainingMinor: Minor
  /** المفتوح من مستخلصات هذا المشروع الآجلة (بعد المحصل عليها) */
  openExtractsMinor: Minor
  openExtractsCount: number
  /** المحصل فعلاً على مستخلصاته الآجلة (توزيع دفتر التحصيل) */
  settledOnExtractsMinor: Minor
}

export interface ClientContractingCard {
  projectsCount: number
  activeProjects: number
  /** مجموع العقود الفعلية (بأوامر التغيير المعتمدة) */
  contractMinor: Minor
  /** قيمة الأعمال المستخلصة عند العميل */
  extractedMinor: Minor
  /** المحتجز القائم لدى العميل */
  retentionHeldMinor: Minor
  /** الدفعات المقدمة المتبقية (التزام العميل لصالحنا حتى تُسترد من المستخلصات) */
  advancesRemainingMinor: Minor
  /** المفتوح من المستخلصات الآجلة */
  openDocsMinor: Minor
  openDocsCount: number
  /** المحصل على المستخلصات الآجلة */
  collectedMinor: Minor
  /** نسبة التحصيل من الأعمال المستخلصة (مقربة لعُشر) */
  collectedPercent: number
  /** المستحق الصافي الآن = المفتوح − المقدمة المتبقية (قد يكون سالباً: العميل دفع مقدماً) */
  netDueMinor: Minor
}

export function clientContractingCard(rows: readonly ClientProjectRow[]): ClientContractingCard {
  const sum = (pick: (row: ClientProjectRow) => number) => rows.reduce((acc, row) => acc + pick(row), 0)
  const extractedMinor = sum((r) => r.extractedMinor)
  const openDocsMinor = sum((r) => r.openExtractsMinor)
  const advancesRemainingMinor = sum((r) => r.advancesRemainingMinor)
  const collectedMinor = sum((r) => r.settledOnExtractsMinor)
  return {
    projectsCount: rows.length,
    activeProjects: rows.filter((r) => r.status === 'active').length,
    contractMinor: sum((r) => r.contractEffectiveMinor),
    extractedMinor,
    retentionHeldMinor: sum((r) => r.retentionHeldMinor),
    advancesRemainingMinor,
    openDocsMinor,
    openDocsCount: sum((r) => r.openExtractsCount),
    collectedMinor,
    collectedPercent: extractedMinor > 0 ? Math.round((collectedMinor / extractedMinor) * 10) / 10 : 0,
    netDueMinor: openDocsMinor - advancesRemainingMinor,
  }
}

/* ═══ §96: فواتير مصروفات المشروعات متعددة البنود (شامل / غير شامل / بدون ضريبة) ═══ */

export type ExpenseTaxMode = 'none' | 'exempt' | 'exclusive' | 'inclusive'

export interface ProjectExpenseLineInput {
  description: string
  kind: CostKind
  qty: number
  unitPriceMinor: Minor
  taxMode: ExpenseTaxMode
  vatPercent?: number
  boqItemId?: number | null
  /** التصنيف الحر المختار من قائمة المنشأة؛ عند حضوره يفرض المستودع kind منه */
  categoryId?: number | null
  /** لقطة اسم التصنيف وقت التسجيل (يملؤها المستودع من القائمة) */
  categoryNameAr?: string
}

export interface ProjectExpenseLineComputed {
  description: string
  kind: CostKind
  /** التصنيف الحر المختار (قد يُحذف من القائمة لاحقاً — الاسم المحفوظ هو المرجع) */
  categoryId?: number | null
  /** لقطة اسم التصنيف وقت التسجيل؛ غيابه = بند قديم قبل التصنيفات الحرة */
  categoryNameAr?: string
  qty: number
  unitPriceMinor: Minor
  taxMode: ExpenseTaxMode
  vatPercent: number
  /** الصافي قبل الضريبة — يدخل حساب 5110 ويُخصم من ربح المشروع */
  netMinor: Minor
  /** ضريبة القيمة المضافة للمدخلات — تُسجَّل في حساب 2102 عند وجودها */
  vatMinor: Minor
  /** الإجمالي الشامل للسطر (netMinor + vatMinor) */
  grossMinor: Minor
  boqItemId?: number | null
}

export function computeProjectExpenseLine(
  input: ProjectExpenseLineInput,
  defaultVatPercent = 14,
): ProjectExpenseLineComputed {
  const qty = Number.isFinite(input.qty) && input.qty > 0 ? input.qty : 0
  const unitPriceMinor = Number.isInteger(input.unitPriceMinor) && input.unitPriceMinor > 0 ? input.unitPriceMinor : 0
  const lineRaw = Math.round(qty * unitPriceMinor)
  const taxMode: ExpenseTaxMode = input.taxMode ?? 'none'
  const vatPercent = taxMode === 'none' || taxMode === 'exempt' ? 0 : (input.vatPercent ?? defaultVatPercent)
  let netMinor = lineRaw
  let vatMinor = 0
  let grossMinor = lineRaw
  if (taxMode === 'exclusive' && vatPercent > 0) {
    netMinor = lineRaw
    vatMinor = Math.round((lineRaw * vatPercent) / 100)
    grossMinor = netMinor + vatMinor
  } else if (taxMode === 'inclusive' && vatPercent > 0) {
    grossMinor = lineRaw
    netMinor = Math.round((grossMinor * 100) / (100 + vatPercent))
    vatMinor = grossMinor - netMinor
  }
  return {
    description: input.description.trim(),
    kind: input.kind,
    categoryId: input.categoryId ?? null,
    ...(input.categoryNameAr?.trim() ? { categoryNameAr: input.categoryNameAr.trim() } : {}),
    qty,
    unitPriceMinor,
    taxMode,
    vatPercent,
    netMinor,
    vatMinor,
    grossMinor,
    boqItemId: input.boqItemId ?? null,
  }
}

export function computeProjectExpenseInvoice(
  lines: readonly ProjectExpenseLineInput[],
  defaultVatPercent = 14,
): {
  lines: ProjectExpenseLineComputed[]
  netMinor: Minor
  vatMinor: Minor
  grossMinor: Minor
  primaryKind: CostKind
  summaryDescription: string
} {
  const computed = lines
    .map((l) => computeProjectExpenseLine(l, defaultVatPercent))
    .filter((l) => l.grossMinor > 0 && l.description.length > 0)
  if (computed.length === 0) {
    throw new Error('أدخل بند مصروف واحداً على الأقل ببيان وقيمة موجبة')
  }
  const netMinor = computed.reduce((s, l) => s + l.netMinor, 0)
  const vatMinor = computed.reduce((s, l) => s + l.vatMinor, 0)
  const grossMinor = computed.reduce((s, l) => s + l.grossMinor, 0)
  const primaryKind = computed[0].kind
  const summaryDescription =
    computed.length === 1
      ? computed[0].description
      : `${computed[0].description} (+${computed.length - 1} بنود أخرى)`
  return { lines: computed, netMinor, vatMinor, grossMinor, primaryKind, summaryDescription }
}

