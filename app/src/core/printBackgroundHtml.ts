/**
 * مقاطع HTML لطبقة صور الطباعة (المستندات) — **للطابعات المستقلة** التي لا تمرّ بقوالب
 * A4/الرول (كشف حساب · إذن مستودع · بوليصة شحن · مستخلص · عقود · ضمان · طبي…) حتى
 * تطبّق «خلفية الطباعة في كل قسم» (طلب المالك 2026-12-06) بالمواصفات نفسها:
 *
 *  • خلفية الصفحة: عنصر ثابت يغطي الصفحة كلها خلف المحتوى (z-index −1) بظهور الخلفية؛
 *  • الترويسة المصوَّرة أعلى المحتوى بارتفاعها الأقصى بالمليمتر، وتُخفي بيانات المنشأة
 *    افتراضياً («أضيف ترويسة وفي المقابل أخفي بيانات شركتي») — الطابعة تقرر ما تُخفيه؛
 *  • التذييل المصوَّر أسفل المحتوى، ويُخفي نص التذييل افتراضياً.
 *
 * كل الصور data URL صالحة مسبقاً (من `resolvePrintBackground`)؛ بلا صور ⇒ مقاطع فارغة
 * تماماً فلا يتغير خرج أي طابعة. الطابعات الحرارية/الملصقات لا تتبنى الخلفية (تصميم).
 */
import { resolvePrintBackground, type PrintBackgroundLayer } from './receipt.ts'

let provider: (() => PrintBackgroundLayer) | null = null

/** يسجّله المخزن مرة — تقرأه الطابعات المستقلة لحظة إعادة البناء دون استيراد المخزن (نمط reportPrint) */
export function registerPrintBackgroundProvider(fn: () => PrintBackgroundLayer): void { provider = fn }

/** طبقة الصور الحالية (المستندات) — بلا مزوّد ⇒ طبقة فارغة */
export function currentPrintBackground(): PrintBackgroundLayer { return provider ? provider() : resolvePrintBackground(undefined) }

/** وسيط اختياري تضيفه الطابعات المستقلة إلى وسطائها: `args: X & PrintBackgroundArg` */
export type PrintBackgroundArg = { print?: PrintBackgroundLayer }

export interface PrintBackgroundFragments {
  /** يُحقن أول `<body>` — ثابت فيغطي كل صفحة مطبوعة */
  pageBackground: string
  /** أعلى محتوى الصفحة */
  headerImage: string
  /** أسفل محتوى الصفحة */
  footerImage: string
  /** الترويسة المصوَّرة تحمل بيانات المنشأة ⇒ تُخفى الترويسة النصية (الاسم/السطور/الشعار) */
  identityHidden: boolean
  /** التذييل المصوَّر يحمل نص التذييل ⇒ يُخفى النص */
  footerTextHidden: boolean
  /** هل توجد أي صورة (لاختبار التوثيق) */
  any: boolean
}

const esc = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function printBackgroundFragments(layer: PrintBackgroundLayer | null | undefined): PrintBackgroundFragments {
  /* تُطبَّع مرة أخرى (صور صالحة فقط وقيماً ضمن حدودها) — قد يمرّ الطالب كائناً خاماً */
  const l = resolvePrintBackground(layer ?? undefined)
  return {
    pageBackground: l.backgroundDataUrl
      ? `<div aria-hidden="true" data-print-background style="position:fixed;inset:0;z-index:-1;pointer-events:none;opacity:${l.backgroundOpacity / 100}"><img src="${esc(l.backgroundDataUrl)}" alt="" style="width:100%;height:100%;object-fit:cover" /></div>`
      : '',
    headerImage: l.headerImageDataUrl
      ? `<div data-print-header-image style="text-align:center;margin:0 0 3mm"><img src="${esc(l.headerImageDataUrl)}" alt="" style="max-height:${l.headerImageHeightMm}mm;max-width:100%;object-fit:contain" /></div>`
      : '',
    footerImage: l.footerImageDataUrl
      ? `<div data-print-footer-image style="text-align:center;margin-top:5mm"><img src="${esc(l.footerImageDataUrl)}" alt="" style="max-height:${l.footerImageHeightMm}mm;max-width:100%;object-fit:contain" /></div>`
      : '',
    identityHidden: l.headerImageHidesIdentity,
    footerTextHidden: l.footerImageHidesFooterText,
    any: Boolean(l.backgroundDataUrl || l.headerImageDataUrl || l.footerImageDataUrl),
  }
}
