/**
 * نموذج إيصال الكاشير للطباعة الحرارية — ShopSys (المرحلة 5)
 * ─────────────────────────────────────────────────────────────
 * منطق خالص: يحوّل فاتورة البيع إلى نموذج إيصال جاهز للقالب
 * (80مم أو 58مم) — الواجهة ترسمه والطابعة تطبعه، بلا حسابات في القالب.
 */
import { exactNonNegativePercent, type Minor } from './money.ts'
import type { CartLine, CartTotals, PaymentMethod } from './pos.ts'
import type { DocumentCharge } from './documentCharges.ts'
import { localDateTimeLabel } from './time.ts'

export type PaperWidth = '80' | '58'

/** قالب الطباعة الافتراضي بعد البيع: إيصال حراري أو فاتورة A4 أو A5 (نصف الورقة — طلب المالك) */
export type InvoiceTemplate = 'thermal' | 'a4' | 'a5' | 'tax' | 'compact' | 'delivery'

/** خيارات شريط الطباعة السريع في شاشة الكاشير — تجاوز مؤقت لا يمس الإعدادات الدائمة */
export const INVOICE_TEMPLATE_OPTIONS: { id: InvoiceTemplate; label: string; sub: string }[] = [
  { id: 'thermal', label: '🖨️ حراري', sub: 'رول 80/58مم' },
  { id: 'a4', label: '📄 A4', sub: 'ورقة كاملة' },
  { id: 'a5', label: '📃 A5', sub: 'نصف ورقة' },
  { id: 'tax', label: '🧾 ضريبي', sub: 'A4 بتفصيل الضريبة' },
  { id: 'compact', label: '📑 مختصر', sub: 'A4 موفر للمساحة' },
  { id: 'delivery', label: '📦 إذن تسليم/استلام', sub: 'كميات بلا أسعار' },
]

/** أنماط فاتورة A4 الاحترافية — منقولة ومكيّفة من قوالب logistics-web */
export type A4Style = 'modern' | 'classic' | 'compact' | 'elegant' | 'royal' | 'ledger' | 'split' | 'letter' | 'register' | 'project'

export const A4_STYLES: { id: A4Style; nameAr: string; desc: string; accent: string }[] = [
  { id: 'modern', nameAr: 'عصري', desc: 'شريط متدرج وبطاقات معلومات أنيقة', accent: '#2563eb' },
  { id: 'classic', nameAr: 'كلاسيكي', desc: 'قالب محاسبي رسمي بإطارات واضحة', accent: '#1e293b' },
  { id: 'compact', nameAr: 'مدمج', desc: 'اقتصادي يضغط كل شيء في ورقة واحدة', accent: '#0d9488' },
  { id: 'elegant', nameAr: 'فاخر', desc: 'زوايا ناعمة وهوية بصرية قوية', accent: '#7c3aed' },
  { id: 'royal', nameAr: 'ملكي', desc: 'تدرج ذهبي داكن وترويسة بارزة — الأجمل للمطبوعات الرسمية (طلب المالك)', accent: '#b45309' },
  { id: 'ledger', nameAr: 'الدفتر الرسمي', desc: 'عنوان وسجل بيانات وجدول محاسبي واضح', accent: '#24364b' },
  { id: 'split', nameAr: 'العمودان', desc: 'هوية المنشأة وبيانات المستند في عمودين', accent: '#285a68' },
  { id: 'letter', nameAr: 'الورقة التجارية', desc: 'ترويسة مراسلات وعنوان مستقل قبل البنود', accent: '#344054' },
  { id: 'register', nameAr: 'السجل التفصيلي', desc: 'بيانات متتابعة وبنود مسطرة وإجماليات أسفلها', accent: '#4a3a2a' },
  { id: 'project', nameAr: 'الأعمال والمشاريع', desc: 'عنوان أعمال بارز وشروط وتوقيعات واضحة', accent: '#24575a' },
]

/* ═════════════ إظهار/إخفاء كل بند من بنود الترويسة (طلب المالك 2026-12-06) ═════════════
   الترويسة المطبوعة تتكوّن من ثلاث مجموعات، لكلٍّ منها مفتاح مستقل لكل بند:
   1) اسم المنشأة والشعار — showCompanyName / showLogo
   2) بيانات المنشأة — سطور الهوية المولّدة من الإعدادات (identityLineVisibility)
      + السطور الحرة التي يدخلها المالك في «سطور الترويسة» (headerLineItems)
   3) بيانات العميل — اسم العميل (showCustomer) وبنوده التفصيلية
      (customerFieldVisibility: جوال/عنوان/رقم ضريبي…) */
/** سطر ترويسة حرّ مع مفتاح إظهاره */
export interface HeaderLineItem {
  text: string
  visible: boolean
}
/** بنود هوية المنشأة المولّدة من الإعدادات العامة (تظهر قبل السطور الحرة) */
export const IDENTITY_HEADER_KEYS = ['address', 'phone', 'electronic', 'taxNumber', 'commercialRegister'] as const
export type IdentityHeaderKey = (typeof IDENTITY_HEADER_KEYS)[number]
export type IdentityHeaderVisibility = Record<IdentityHeaderKey, boolean>
export const IDENTITY_HEADER_LABELS: Record<IdentityHeaderKey, string> = {
  address: 'العنوان', phone: 'الهاتف', electronic: 'البريد والموقع', taxNumber: 'الرقم الضريبي', commercialRegister: 'السجل التجاري',
}
export const DEFAULT_IDENTITY_HEADER_VISIBILITY: IdentityHeaderVisibility = { address: true, phone: true, electronic: true, taxNumber: true, commercialRegister: true }
/** بنود بيانات العميل التفصيلية القابلة للإظهار/الإخفاء في المطبوع */
export const CUSTOMER_FIELD_KEYS = ['customerType', 'phone', 'address', 'taxNumber', 'commercialReg', 'nationalId', 'email', 'contactPerson', 'contactPhone', 'contactEmail'] as const
export type CustomerFieldKey = (typeof CUSTOMER_FIELD_KEYS)[number]
export type CustomerFieldVisibility = Record<CustomerFieldKey, boolean>
export const CUSTOMER_FIELD_LABELS: Record<CustomerFieldKey, string> = {
  customerType: 'نوع العميل', phone: 'الجوال', address: 'العنوان', taxNumber: 'الرقم الضريبي', commercialReg: 'السجل التجاري',
  nationalId: 'الهوية/الإقامة', email: 'البريد', contactPerson: 'مسؤول التواصل', contactPhone: 'هاتف التواصل', contactEmail: 'بريد التواصل',
}
export const DEFAULT_CUSTOMER_FIELD_VISIBILITY: CustomerFieldVisibility = {
  customerType: true, phone: true, address: true, taxNumber: true, commercialReg: true, nationalId: true, email: true, contactPerson: true, contactPhone: true, contactEmail: true,
}
/** القائمة الكاملة للسطور الحرة مع حالة كل سطر — من headerLineItems أو مشتقة من headerLines (كلها ظاهرة: إعدادات قديمة) */
export function headerLineItemsOf(settings: Pick<ReceiptSettings, 'headerLines' | 'headerLineItems'>): HeaderLineItem[] {
  if (settings.headerLineItems && settings.headerLineItems.length) return settings.headerLineItems
  return (settings.headerLines ?? []).map((text) => ({ text, visible: true }))
}
/** الأسطر الحرة الظاهرة فقط — تُكتب في headerLines لتقرأها كل العارضات كما كانت */
export function visibleHeaderLines(items: readonly HeaderLineItem[]): string[] {
  return items.filter((item) => item.visible).map((item) => item.text)
}
/** مفتاح إظهار بند هوية منشأة — undefined/القديم = ظاهر */
export function identityHeaderVisible(settings: { identityLineVisibility?: Partial<IdentityHeaderVisibility> | null } | null | undefined, key: IdentityHeaderKey): boolean {
  return settings?.identityLineVisibility?.[key] !== false
}
/** مفتاح إظهار بند بيانات عميل — undefined/القديم = ظاهر */
export function customerFieldVisible(settings: { customerFieldVisibility?: Partial<CustomerFieldVisibility> | null } | null | undefined, key: CustomerFieldKey): boolean {
  return settings?.customerFieldVisibility?.[key] !== false
}

/* ═══════════ خلفية الطباعة (طلب المالك 2026-12-06): عناصر منفصلة قابلة لإعادة الاستخدام ═══════════
   «أضيف خلفية بها العلامة المائية والترويسة والتذييل، ويمكن إضافة كل شيء بشكل منفصل
   بدلا من كتابة كل شيء كل مرة — مثلا أضيف ترويسة وفي المقابل أخفي بيانات شركتي لأنها
   موجودة في الترويسة». أربع طبقات مستقلة كلها اختيارية:
     1) خلفية الصفحة   — صورة تملأ الورقة خلف المحتوى بشفافية يضبطها المالك
     2) العلامة المائية — نص شفاف مائل (قائمة من قبل: watermark* أدناه)
     3) الترويسة المصوَّرة — صورة أعلى الصفحة تحلّ محل اسم المنشأة وسطورها وشعاره
     4) التذييل المصوَّر — صورة أسفل الصفحة تحلّ محل نص التذييل
   تُرفع الصورة مرة إلى «مكتبة عناصر الطباعة» (printAssets في إعدادات التطبيق) ثم
   تُدرج في أي قسم — الفواتير والتقارير والخطابات — بنسخة منها كقوالب Word. */
export type PrintAssetKind = 'background' | 'header' | 'footer'
export const PRINT_ASSET_KINDS: readonly PrintAssetKind[] = ['background', 'header', 'footer']
export const PRINT_ASSET_KIND_AR: Record<PrintAssetKind, string> = { background: 'خلفية صفحة', header: 'ترويسة', footer: 'تذييل' }
/** عنصر مكتبة محفوظ — صورة واحدة تُعاد في كل قسم */
export interface PrintAsset {
  id: string
  kind: PrintAssetKind
  name: string
  dataUrl: string
  createdAt: string
}
/** حد حجم صور العناصر (بايت) — يكفي ترويسة A4 بجودة طباعة دون تضخيم التخزين */
export const PRINT_ASSET_MAX_BYTES = 1_500_000
/** ميزانية المكتبة كلها (محارف data URL ≈ بايت) — نسخة الويب تحفظ في localStorage بسقف ~5MB فلا يُترك الحفظ يفشل بصمت */
export const PRINT_ASSET_LIBRARY_MAX_BYTES = 4_000_000
export const PRINT_ASSET_LIBRARY_MAX_COUNT = 60
/** يُبقي أحدث العناصر ضمن الميزانية والعدد — الأقدم يسقط (الدفع يُحفظ أولاً بالترتيب) */
export function fitPrintAssetLibrary<T extends { dataUrl: string }>(assets: readonly T[]): T[] {
  const kept = assets.slice(-PRINT_ASSET_LIBRARY_MAX_COUNT)
  let total = kept.reduce((sum, asset) => sum + asset.dataUrl.length, 0)
  const result = [...kept]
  while (result.length > 1 && total > PRINT_ASSET_LIBRARY_MAX_BYTES) total -= (result.shift() as T).dataUrl.length
  return result
}
/** صورة عنصر طباعة صالحة: PNG/JPEG/WebP بصيغة data فقط — لا svg ولا روابط */
export function validPrintAssetDataUrl(value: unknown): value is string {
  return typeof value === 'string' && value.length <= PRINT_ASSET_MAX_BYTES
    && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)
}
/** حدود قيم التخصيص — تُطبَّع بها القيم المستعادة من نسخة احتياطية معدّلة */
export const PRINT_ASSET_LIMITS = {
  backgroundOpacity: { min: 5, max: 100, fallback: 100 },
  headerImageHeightMm: { min: 15, max: 90, fallback: 40 },
  footerImageHeightMm: { min: 8, max: 60, fallback: 25 },
} as const
/** قيمة ضمن مدى — غير المنتهية/النصية تسقط للافتراضي، والصفر يُقبل حيث يسمح المدى */
export function clampPrintAssetNumber(value: unknown, limits: { min: number; max: number; fallback: number }): number {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(limits.max, Math.max(limits.min, n)) : limits.fallback
}
/** خلفية الطباعة كما تُطبَّق فعلاً: الصور الصالحة فقط والقيم ضمن حدودها */
export interface PrintBackgroundLayer {
  backgroundDataUrl: string
  backgroundOpacity: number
  headerImageDataUrl: string
  headerImageHeightMm: number
  /** عند وجود ترويسة مصوَّرة تُخفى بيانات المنشأة (الاسم/السطور/الشعار) ما لم يُعطَّل ذلك صراحةً */
  headerImageHidesIdentity: boolean
  footerImageDataUrl: string
  footerImageHeightMm: number
  footerImageHidesFooterText: boolean
}
export function resolvePrintBackground(settings: {
  backgroundDataUrl?: unknown; backgroundOpacity?: unknown
  headerImageDataUrl?: unknown; headerImageHeightMm?: unknown; headerImageHidesIdentity?: unknown
  footerImageDataUrl?: unknown; footerImageHeightMm?: unknown; footerImageHidesFooterText?: unknown
} | null | undefined): PrintBackgroundLayer {
  const s = settings ?? {}
  const headerImageDataUrl = validPrintAssetDataUrl(s.headerImageDataUrl) ? s.headerImageDataUrl : ''
  const footerImageDataUrl = validPrintAssetDataUrl(s.footerImageDataUrl) ? s.footerImageDataUrl : ''
  return {
    backgroundDataUrl: validPrintAssetDataUrl(s.backgroundDataUrl) ? s.backgroundDataUrl : '',
    backgroundOpacity: clampPrintAssetNumber(s.backgroundOpacity, PRINT_ASSET_LIMITS.backgroundOpacity),
    headerImageDataUrl,
    headerImageHeightMm: clampPrintAssetNumber(s.headerImageHeightMm, PRINT_ASSET_LIMITS.headerImageHeightMm),
    // الافتراضي: الترويسة المصوَّرة تحمل بيانات المنشأة فتُخفى الترويسة النصية (طلب المالك)
    headerImageHidesIdentity: Boolean(headerImageDataUrl) && s.headerImageHidesIdentity !== false,
    footerImageDataUrl,
    footerImageHeightMm: clampPrintAssetNumber(s.footerImageHeightMm, PRINT_ASSET_LIMITS.footerImageHeightMm),
    footerImageHidesFooterText: Boolean(footerImageDataUrl) && s.footerImageHidesFooterText !== false,
  }
}

export interface ReceiptSettings {
  /** إعدادات الرول المستقلة؛ غيابها يحافظ على إعدادات الطباعة القديمة. */
  thermalPrint?: ThermalPrintSettings

  paperWidth: PaperWidth
  defaultTemplate: InvoiceTemplate
  a4Style: A4Style
  /** اللون الرئيسي للقالب (سداسي مثل #6366f1) */
  accentColor: string
  shopName: string
  headerLines: string[] // عنوان، هاتف، رقم ضريبي…
  footerText: string // «شكراً لزيارتكم…»
  /** شعار المحل (Data URL بعد الرفع من الإعدادات) — '' يعني بدون شعار */
  logoDataUrl: string
  /** موضع الشعار في رأس فاتورة A4 (طلب المالك): بجانب الاسم / فوق الاسم في المنتصف / منتصف الرأس */
  logoPosition: 'side' | 'above' | 'center'
  /** حجم الشعار بالمليمتر (ارتفاع أقصى) 10–60 */
  logoSizeMm: number
  /** شفافية الشعار 10–100٪ */
  logoOpacity: number
  /** علامة مائية اختيارية على فاتورة A4 — بتحكم كامل (طلب المالك) */
  watermarkEnabled: boolean
  watermarkText: string
  /** زاوية الميل بالدرجات: -90 إلى 90 (سالب = مائل يميناً) */
  watermarkRotation: number
  /** حجم الخط بالنقاط 24–140 */
  watermarkSizePt: number
  /** الشفافية 3–30٪ — فوق ذلك تطغى على المحتوى */
  watermarkOpacity: number
  /** لون العلامة المائية */
  watermarkColor: string
  // ─── تحكم كامل في إظهار/إخفاء عناصر الفاتورة ───
  showLogo: boolean
  showHeaderLines: boolean
  /** رقم هاتف المنشأة المسجل وسطور الهاتف في ترويسة الفاتورة. */
  showShopPhone: boolean
  /** قيمة هوية الفرع الفعلية؛ تُحقن عند حل إعدادات الطباعة ولا يحررها مفتاح الإظهار. */
  identityPhone?: string
  /** اسم المنشأة في الترويسة — undefined/true = ظاهر (طلب المالك 2026-12-06: حرية إظهار/إخفاء كل بند). */
  showCompanyName?: boolean
  /**
   * السطور الحرة **كلها** مع حالة كل سطر (بيانات المنشأة: عنوان/هاتف/رقم ضريبي/سجل/بريد…).
   * `headerLines` يبقى قائمة **الأسطر الظاهرة فقط** — المصدر الوحيد لكل العارضات — ويُحدَّث معه
   * في كل كتابة؛ عند غيب headerLineItems (إعدادات قديمة) تُشتق القائمة من headerLines كلها ظاهرة.
   */
  headerLineItems?: HeaderLineItem[]
  /** إظهار/إخفاء كل بند من بنود هوية المنشأة المولّدة (العنوان/الهاتف/البريد/الرقم الضريبي/السجل) — undefined = الكل ظاهر */
  identityLineVisibility?: IdentityHeaderVisibility
  /** إظهار/إخفاء كل بند من بنود بيانات العميل في المطبوع — undefined = الكل ظاهر */
  customerFieldVisibility?: CustomerFieldVisibility
  /**
   * بيانات العميل التفصيلية (جوال/عنوان/رقم ضريبي…) تحت اسمه في فاتورة البيع والمرتجع —
   * افتراضياً لا تُطبع (كما كانت) حتى يفعّلها المالك؛ عرض السعر/المستندات الرسمية تطبعها دائماً
   * ويتحكم فيها customerFieldVisibility وحده.
   */
  showCustomerDetails?: boolean
  showDate: boolean
  showCustomer: boolean
  showPayment: boolean
  showItemCounts: boolean
  showDiscount: boolean
  showTaxSummary: boolean
  /** اسم القائم بالطباعة على الإيصال الحراري (طلب المالك: قابل للإظهار والإخفاء) */
  showOperator: boolean
  /** المبلغ كتابةً (تفقيط) — فاتورة A4 */
  showWords: boolean
  /** خانتا التوقيع — فاتورة A4 */
  showSignatures: boolean
  showFooter: boolean
  /** حجم خط الإيصال الحراري (طلب المالك 2026-10-01): كبير وعريض افتراضياً — عادي = المقاسات القديمة */
  fontScale?: 'normal' | 'large'
  /** خيار عابر لقالب إذن التسليم/الاستلام؛ لا يُحفظ في الإعدادات */
  hidePrices?: boolean
  /* ─── خلفية الطباعة (طلب المالك 2026-12-06) — ثلاث طبقات مصوَّرة مستقلة، تُقرأ عبر resolvePrintBackground ─── */
  /** صورة خلفية الصفحة (Data URL) خلف المحتوى — '' = بلا */
  backgroundDataUrl?: string
  /** ظهور الخلفية 5–100٪ */
  backgroundOpacity?: number
  /** صورة ترويسة أعلى الصفحة — تحلّ بيانات المنشأة النصية */
  headerImageDataUrl?: string
  /** أقصى ارتفاع للترويسة المصوَّرة 15–90 مم */
  headerImageHeightMm?: number
  /** إخفاء اسم المنشأة وسطورها وشعارها عند وجود ترويسة مصوَّرة — الافتراضي نعم */
  headerImageHidesIdentity?: boolean
  /** صورة تذييل أسفل الصفحة */
  footerImageDataUrl?: string
  /** أقصى ارتفاع للتذييل المصوَّر 8–60 مم */
  footerImageHeightMm?: number
  /** إخفاء نص التذييل عند وجود تذييل مصوَّر — الافتراضي نعم */
  footerImageHidesFooterText?: boolean
  /* ─── مفاتيح الطباعة الثلاثة (طلب المالك) — تُعرض كأزرار «مفتاح كهرباء» ───
     كلها **مطفأة افتراضياً**؛ يمكن تغيير الافتراضي من إعدادات الطباعة. */
  /** طباعة مباشرة صامتة بلا مربع حوار ويندوز */
  silentPrint: boolean
  /** طباعة كاشير حرارية مباشرة بدل الفاتورة الكبيرة */
  cashierPrint: boolean
  /** طباعة تلقائية فور حفظ الفاتورة (بالنمط الذي يحدده الزران الآخران) */
  printAfterSave: boolean
}

/** عناصر التصميم التي يمكن ضبطها للرول دون تغيير فاتورة الورق الثابت. */
export type ThermalPrintSettings = Pick<ReceiptSettings, 'paperWidth' | 'accentColor' | 'showLogo' | 'showCompanyName' | 'showShopPhone' | 'showDate' | 'showOperator' | 'showCustomerDetails' | 'showTaxSummary' | 'showFooter' | 'fontScale' | 'footerText' | 'headerImageDataUrl' | 'headerImageHeightMm' | 'headerImageHidesIdentity' | 'footerImageDataUrl' | 'footerImageHeightMm' | 'footerImageHidesFooterText'>

/** لا تنسخ الهوية أو إعدادات الحساب إلى ملف القالب؛ هوية الفرع تبقى مرجعها الأصلي. */
export function thermalPrintSnapshot(settings: ReceiptSettings): ThermalPrintSettings {
  const current = settings.thermalPrint
  return {
    paperWidth: current?.paperWidth ?? settings.paperWidth,
    accentColor: current?.accentColor ?? settings.accentColor,
    showLogo: current?.showLogo ?? settings.showLogo,
    showCompanyName: current?.showCompanyName ?? (settings.showCompanyName !== false),
    showShopPhone: current?.showShopPhone ?? settings.showShopPhone,
    showDate: current?.showDate ?? settings.showDate,
    showOperator: current?.showOperator ?? settings.showOperator,
    showCustomerDetails: current?.showCustomerDetails ?? settings.showCustomerDetails ?? false,
    showTaxSummary: current?.showTaxSummary ?? settings.showTaxSummary,
    showFooter: current?.showFooter ?? settings.showFooter,
    fontScale: current?.fontScale ?? settings.fontScale ?? 'large',
    footerText: current?.footerText ?? settings.footerText,
    headerImageDataUrl: current?.headerImageDataUrl ?? settings.headerImageDataUrl ?? '',
    headerImageHeightMm: current?.headerImageHeightMm ?? settings.headerImageHeightMm ?? 40,
    headerImageHidesIdentity: current?.headerImageHidesIdentity ?? settings.headerImageHidesIdentity ?? true,
    footerImageDataUrl: current?.footerImageDataUrl ?? settings.footerImageDataUrl ?? '',
    footerImageHeightMm: current?.footerImageHeightMm ?? settings.footerImageHeightMm ?? 25,
    footerImageHidesFooterText: current?.footerImageHidesFooterText ?? settings.footerImageHidesFooterText ?? true,
  }
}

export function resolveThermalPrintSettings(settings: ReceiptSettings): ReceiptSettings {
  return settings.thermalPrint ? { ...settings, ...thermalPrintSnapshot(settings) } : settings
}

export const DEFAULT_RECEIPT_SETTINGS: ReceiptSettings = {
  paperWidth: '80',
  defaultTemplate: 'thermal',
  a4Style: 'modern',
  accentColor: '#6366f1',
  shopName: '',
  headerLines: [],
  footerText: 'شكراً لزيارتكم 🌹',
  logoDataUrl: '',
  logoPosition: 'side',
  logoSizeMm: 22,
  logoOpacity: 100,
  watermarkEnabled: false,
  watermarkText: '',
  watermarkRotation: -30,
  watermarkSizePt: 72,
  watermarkOpacity: 8,
  watermarkColor: '#64748b',
  showLogo: true,
  showHeaderLines: true,
  showShopPhone: true,
  showDate: true,
  showCustomer: true,
  showPayment: true,
  showItemCounts: true,
  showDiscount: true,
  showTaxSummary: true,
  showOperator: true,
  showWords: true,
  showSignatures: true,
  showFooter: true,
  fontScale: 'large',
  silentPrint: false,
  cashierPrint: false,
  printAfterSave: false
}

export interface ReceiptRow {
  nameAr: string
  qtyLabel: string // «2» أو «0.750 كجم»
  unitPriceMinor: Minor
  totalMinor: Minor // بعد خصم السطر
  discountPercent: number
  /** نسبة ضريبة هذا السطر المطبوعة بجانب البند؛ null للمستندات غير الضريبية */
  vatPercent: number | null
  /** سيريالات/IMEI القطع المعيّنة — تُطبع تحت اسم الصنف (نمط موبايل شوب) */
  serials: string[]
  /** ملاحظة البند (عمود الملاحظات) — تُطبع تحت اسم الصنف */
  notes?: string
}

export interface ReceiptModel {
  shopName: string
  headerLines: string[]
  /** رقم هوية الفرع لحظة بناء النموذج، لا هوية الفرع المعروض عند المعاينة. */
  identityPhone?: string
  /** عنوان المستند المطبوع — الافتراضي «فاتورة مبيعات»؛ للمرتجع: «مرتجع مبيعات» */
  docTitle?: string
  /** اسم المحاسب/الكاشير الذي نفّذ الطباعة الحالية */
  operatorName?: string
  invoiceNumber: string
  /** الرقم المرجعي للتتبع — يُطبع تحت رقم الفاتورة ويبحث به العميل لاحقاً */
  refCode: string
  dateLabel: string // 2026-09-14 22:10
  customerName: string // «عميل نقدي» أو الاسم
  /**
   * سطور بيانات العميل التفصيلية تحت الاسم (جوال/رقم ضريبي/سجل/عنوان/مسؤول التواصل…) —
   * الحقول الممتلئة فقط؛ لا تُطبع تسمية حقل فارغ أبداً (طلب المالك لعروض الأسعار).
   */
  customerLines?: string[]
  /** سطور العميل المتاحة للرول عند تفعيلها، مستقلة عن ظهورها في A4. */
  thermalCustomerLines?: string[]
  /**
   * صفوف بيانات خاصة بالمستند بجانب رقمه وتاريخه (مثلاً «عنوان الأعمال» و«ساري حتى» لعرض السعر) —
   * المستندات الأخرى لا تمررها فلا يتغير شيء في مطبوعاتها.
   */
  meta?: { label: string; value: string }[]
  paymentLabel: string // كاش / آجل — فارغ = لا صف «طريقة الدفع» (مستند لا يُدفع كعرض السعر)
  rows: ReceiptRow[]
  itemCount: number // عدد الأسطر
  totalQty: number // إجمالي القطع (الوزني يُحسب بقيمته)
  grossMinor: Minor
  taxBaseMinor: Minor // الصافي قبل الضريبة (قد يشمل مبالغ معفاة)
  taxBaseLabel?: string
  discountMinor: Minor // إجمالي الخصومات (يظهر فقط إن وجد)
  taxLabel: string | null // «ض.ق.م 14٪ (مشمولة)» أو null
  /** تسمية محايدة عن قالب الطباعة، للسماح باستقلال خيار إظهار الضريبة. */
  taxLabelWhenVisible?: string | null
  taxMinor: Minor
  totalMinor: Minor // المستحق النهائي
  /** المحصل وقت البيع (الدفع المجزأ) — يُطبع «المدفوع/المتبقي» عندما لا يساوي الإجمالي */
  paidMinor: Minor
  remainingMinor: Minor
  footerText: string
  /** رمز QR زاتكا (Data URL) — يُطبع أسفل الفاتورة عند تفعيل الميزة (القرار 30) */
  qrDataUrl?: string
  /**
   * خانات توقيع خاصة بالمستند (سند التسليم: «توقيع المستلم» باسمه ورقم هويته وتوقيعه
   * المرسوم) — تحلّ محل خانتَي «البائع/المستلم» الافتراضيتين في كل القوالب.
   */
  signatureBlocks?: { role: string; caption?: string; dataUrl?: string }[]
  /**
   * مستند توثيقي (سند التسليم): لا ذمة ولا تحصيل — الطابعات تسمّي الرقم «رقم
   * المستند» بدل «رقم الفاتورة»، وتحجب «المدفوع/المتبقي (آجل)» و«المبلغ كتابةً»
   * و«الإجمالي المستحق» حتى لا يُقرأ كمبلغ مستحق على العميل.
   */
  documentary?: boolean
}

/** سطور الترويسة المرئية في كل قوالب الفواتير، دون تغيير النموذج أو الإعدادات المحفوظة. */
export function invoiceHeaderLines(model: ReceiptModel, settings: ReceiptSettings): string[] {
  if (!settings.showHeaderLines) return []
  if (settings.showShopPhone !== false) return model.headerLines
  const digits = (value: string) => value.replace(/[٠-٩۰-۹]/g, char => String('٠١٢٣٤٥٦٧٨٩'.indexOf(char) >= 0 ? '٠١٢٣٤٥٦٧٨٩'.indexOf(char) : '۰۱۲۳۴۵۶۷۸۹'.indexOf(char))).replace(/[^0-9]/g, '')
  const registeredPhone = digits(model.identityPhone ?? '')
  return model.headerLines.filter(line => {
    if (/(?:هاتف|تليفون|تلفون|جوال|موبايل|(?:^|[^a-z])(?:phone|tel|mobile)(?:[^a-z]|$))/i.test(line)) return false
    // يحجب الرقم المسجل أيضاً عند تكراره في سطر مخصص دون تسمية.
    return registeredPhone.length < 6 || !digits(line).includes(registeredPhone)
  })
}

/** بناء نموذج الإيصال من الفاتورة — كل الأرقام من totals المحفوظة (لا إعادة حساب) */
export function buildReceiptModel(args: {
  invoiceNumber: string
  refCode?: string
  dateIso: string
  lines: CartLine[]
  /** رسوم لا تُخصم بخصم السطور، تضاف كصفوف منفصلة في الطباعة. */
  customerCharges?: readonly DocumentCharge[]
  totals: CartTotals
  payment: PaymentMethod
  /** المحصل وقت البيع (الدفع المجزأ) — undefined = حسب payment */
  paidMinor?: Minor
  /** اسم القائم بالطباعة؛ عند غيابه يستخدم اسم المالك الافتراضي */
  operatorName?: string
  customerName: string | null
  /** بنود بيانات العميل التفصيلية تحت اسمه — تُبنى بـinvoiceCustomerLines حسب إعدادات الإظهار */
  customerLines?: string[]
  /** سطور العميل المتاحة للرول عند تفعيلها، مستقلة عن ظهورها في A4. */
  thermalCustomerLines?: string[]
  taxPercent: number
  taxInclusive: boolean
  /** النسخة المثبتة على فاتورة البيع؛ عدم وجودها يبقي مظهر القديم كما كان. */
  roundingVersion?: 2
  /** فرق تقريبات المرتجع التراكمي عن سطوره منفردة، يطبع كسطر توضيحي. */
  roundingAdjustmentMinor?: Minor
  settings: ReceiptSettings
}): ReceiptModel {
  const { totals, settings } = args
  const charges = args.customerCharges ?? []
  const lines: CartLine[] = [...args.lines, ...charges.map((charge, index) => ({ itemId: -(index + 1), nameAr: charge.nameAr, qty: 1, unitPriceMinor: charge.amountMinor, unitCostMinor: 0, discountPercent: 0, soldByWeight: false, vatPercentOverride: charge.taxable ? args.taxPercent : 0 }))]
  const rows: ReceiptRow[] = lines.map((l) => {
    const gross = Math.round(l.unitPriceMinor * l.qty)
    const net = args.roundingVersion === 2 ? gross - exactNonNegativePercent(gross, l.discountPercent) : Math.round(gross * (1 - l.discountPercent / 100))
    return {
      nameAr: l.nameAr,
      qtyLabel: l.soldByWeight ? `${l.qty} كجم` : String(l.qty),
      unitPriceMinor: l.unitPriceMinor,
      totalMinor: net,
      discountPercent: l.discountPercent,
      vatPercent: l.vatPercentOverride ?? args.taxPercent,
      serials: l.serials ?? [],
      notes: l.notes ?? '',
    }
  })
  if (args.roundingAdjustmentMinor) {
    if (!Number.isSafeInteger(args.roundingAdjustmentMinor)) throw new Error('تسوية تقريب المرتجع غير صالحة')
    rows.push({ nameAr: 'تسوية تقريب المرتجع التراكمي', qtyLabel: '—', unitPriceMinor: 0, totalMinor: args.roundingAdjustmentMinor, discountPercent: 0, vatPercent: null, serials: [] })
  }
  const totalQty = Math.round(lines.reduce((a, l) => a + l.qty, 0) * 1000) / 1000
  // الدفع المجزأ (بلاغ المالك): المدفوع والمتبقي يُطبعان — لا قيمة الفاتورة وحدها
  const paid = args.paidMinor ?? (args.payment === 'cash' ? totals.totalMinor : 0)
  const remaining = totals.totalMinor - paid
  const vatSet = [...new Set(lines.map((l) => l.vatPercentOverride ?? args.taxPercent))].sort((a, b) => a - b)
  /* قرار المالك: لا تُكتب «معفى» ولا ما شابهها في الفاتورة — النسب الصفرية
     تُحذف من التسمية، وإن لم تبق نسبة موجبة فلا يُطبع سطر ضريبة أصلاً. */
  const vatLabel = vatSet.filter((p) => p > 0).map((p) => `${p}٪`).join(' / ')
  const taxLabelWhenVisible =
    totals.taxMinor > 0 && vatLabel
      ? `ض.ق.م من السطور ${vatLabel} ${args.taxInclusive ? (charges.some(charge => charge.taxable && charge.amountMinor > 0) ? '(ضريبة الأصناف مشمولة والرسوم مضافة)' : '(مشمولة في الإجمالي)') : '(مضافة)'}`
      : null
  const taxLabel = settings.showTaxSummary ? taxLabelWhenVisible : null
  return {
    shopName: settings.shopName || 'تَحَكَّم',
    headerLines: settings.headerLines.filter((l) => l.trim()),
    identityPhone: settings.identityPhone,
    operatorName: args.operatorName?.trim() || 'المالك',
    invoiceNumber: args.invoiceNumber,
    refCode: args.refCode ?? '',
    dateLabel: localDateTimeLabel(args.dateIso),
    customerName: args.customerName ?? 'عميل نقدي',
    ...(args.customerLines?.length ? { customerLines: args.customerLines } : {}),
    ...(args.thermalCustomerLines !== undefined ? { thermalCustomerLines: args.thermalCustomerLines } : {}),
    paymentLabel: remaining <= 0 ? 'نقدي' : paid > 0 ? 'مجزأ — جزء محصل والباقي آجل' : 'آجل',
    rows,
    itemCount: lines.length,
    totalQty,
    grossMinor: totals.grossMinor + charges.reduce((sum, charge) => sum + charge.amountMinor, 0),
    taxBaseMinor: totals.taxBaseMinor,
    ...(lines.some(line => line.vatPercentOverride === 0 || (line.vatExemptPerUnitMinor ?? 0) > 0) ? { taxBaseLabel: 'صافي القيمة قبل الضريبة' } : {}),
    discountMinor: totals.discountMinor,
    taxLabel,
    taxLabelWhenVisible,
    taxMinor: totals.taxMinor,
    totalMinor: totals.totalMinor,
    paidMinor: paid,
    remainingMinor: remaining,
    footerText: settings.footerText,
  }
}

/**
 * باني نموذج طباعة عام لمستندات المشتريات (طلب المالك — طباعة فاتورة الشراء
 * ومرتجعه بقوالب الكاشير الثلاثة): سطور مبسطة اسم/كمية/سعر/إجمالي بلا ضريبة
 * مبيعات — الضريبة هناك مدخلات وليست عرضاً للعميل.
 */
export function buildSimpleDocModel(args: {
  docTitle: string
  invoiceNumber: string
  refCode: string
  dateIso: string
  partyLabel: string // اسم المورد
  paymentLabel: string
  /** سطور بيانات الطرف التفصيلية تحت الاسم — الحقول الممتلئة فقط */
  customerLines?: string[]
  /** صفوف بيانات خاصة بالمستند بجانب رقمه وتاريخه */
  meta?: { label: string; value: string }[]
  /** وحدة الكمية تُلحق برقمها في عمود «الكمية» («20 كيس») — سندات التسليم وجداول الكميات */
  rows: { nameAr: string; qty: number; unit?: string; unitPriceMinor: Minor; totalMinor: Minor; notes?: string }[]
  totalMinor: Minor
  paidMinor: Minor
  /** اسم المحاسب/الكاشير الذي نفّذ الطباعة الحالية */
  operatorName?: string
  settings: ReceiptSettings
  /** سطر ملخص إضافي يُبرز في الحاشية (مثلاً «مصاريف شحن وجمارك: …») */
  extraFooter?: string
  /**
   * ضريبة المستند (طلب المالك لعروض الأسعار): تُطبع بثلاثة أسطر بترتيب ثابت —
   * الإجمالي (قبل الضريبة) ثم الضريبة ثم الإجمالي بالضريبة. بلاها يبقى المستند
   * بلا ضريبة كما كان (فواتير المشتريات المبسطة).
   */
  tax?: { label: string; minor: Minor; baseMinor: Minor }
  /** خانات توقيع خاصة بالمستند (سند التسليم) — تغيّر خانتَي التوقيع الافتراضيتين */
  signatureBlocks?: { role: string; caption?: string; dataUrl?: string }[]
  /** مستند توثيقي بلا ذمة (سند التسليم) — يُخفي ألفاظ التحصيل في كل القوالب */
  documentary?: boolean
}): ReceiptModel {
  const rows: ReceiptRow[] = args.rows.map((r) => ({
    nameAr: r.nameAr,
    qtyLabel: r.unit?.trim() ? `${r.qty} ${r.unit.trim()}` : String(r.qty),
    unitPriceMinor: r.unitPriceMinor,
    totalMinor: r.totalMinor,
    discountPercent: 0,
    vatPercent: null,
    serials: [],
    notes: r.notes ?? '',
  }))
  const totalQty = Math.round(args.rows.reduce((a, r) => a + r.qty, 0) * 1000) / 1000
  return {
    shopName: args.settings.shopName || 'تَحَكَّم',
    headerLines: args.settings.headerLines.filter((l) => l.trim()),
    identityPhone: args.settings.identityPhone,
    operatorName: args.operatorName?.trim() || 'المالك',
    docTitle: args.docTitle,
    invoiceNumber: args.invoiceNumber,
    refCode: args.refCode,
    dateLabel: localDateTimeLabel(args.dateIso),
    customerName: args.partyLabel,
    ...(args.customerLines?.length ? { customerLines: args.customerLines } : {}),
    ...(args.meta?.length ? { meta: args.meta } : {}),
    paymentLabel: args.paymentLabel,
    rows,
    itemCount: rows.length,
    totalQty,
    grossMinor: args.tax ? args.tax.baseMinor : args.totalMinor,
    taxBaseMinor: args.tax ? args.tax.baseMinor : args.totalMinor,
    discountMinor: 0,
    taxLabel: args.tax ? args.tax.label : null,
    taxMinor: args.tax ? args.tax.minor : 0,
    totalMinor: args.totalMinor,
    paidMinor: args.paidMinor,
    remainingMinor: args.totalMinor - args.paidMinor,
    footerText: args.extraFooter ? `${args.extraFooter}${args.settings.footerText ? ' — ' + args.settings.footerText : ''}` : args.settings.footerText,
    ...(args.signatureBlocks?.length ? { signatureBlocks: args.signatureBlocks } : {}),
    ...(args.documentary ? { documentary: true } : {}),
  }
}
