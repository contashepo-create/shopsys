/**
 * طباعة موحدة لأي مستند (طلب المالك — تعميم قوالب الكاشير الثلاثة):
 * فاتورة بيع/مرتجع بيع/فاتورة شراء/مرتجع شراء — كلها تُطبع بنفس المحرك
 * حراري / A4 / A5، والقالب يُختار لحظة الطباعة بلا تغيير الإعدادات الدائمة.
 *
 * «كميات فقط» (سند التسليم بلا أسعار): طبقة فوق القالب المختار لا قالبًا بديلًا —
 * يبقى القالب (حراري/A4/A5/ضريبي/مختصر) ونمط A4 (عصري/ملكي/…) كما اختار المالك،
 * وتُخفى الأسعار والإجماليات فقط (بلاغ المالك 2026-12-07: «لا تتبع القوالب المتاحة
 * للفاتورة وثابتة عند قالب واحد»).
 */
import type { ReceiptModel, ReceiptSettings, InvoiceTemplate } from '../../core/receipt.ts'
import type { CurrencyConfig } from '../../core/money.ts'
import { renderReceiptHtml, printHtml } from './printReceipt.ts'
import { renderInvoiceA4Html } from './printInvoiceA4.ts'
import { openPrintPreview } from '../components/printPreviewStore.ts'
import { useAppStore } from '../../stores/app.store.ts'

export interface BuildModelOptions {
  /** مستند كميات فقط: يخفي الأسعار/الإجماليات/الضريبة/المبلغ كتابةً فوق أي قالب */
  hidePrices?: boolean
}

/** إعدادات «كميات فقط» فوق إعدادات الطباعة الحالية — بلا مساس بالقالب أو النمط */
export function quantitiesOnly(settings: ReceiptSettings): ReceiptSettings {
  return { ...settings, hidePrices: true, showDiscount: false, showTaxSummary: false, showWords: false }
}

export function buildModelHtml(
  model: ReceiptModel,
  cur: CurrencyConfig,
  settings: ReceiptSettings,
  template: InvoiceTemplate,
  options?: BuildModelOptions,
): string {
  const effective: ReceiptSettings = template === 'delivery'
    ? { ...quantitiesOnly(settings), a4Style: 'classic' }
    : template === 'compact'
      ? { ...settings, a4Style: 'compact', showWords: false }
      : template === 'tax'
        ? { ...settings, showTaxSummary: true }
        : settings
  const resolved = options?.hidePrices && !effective.hidePrices ? quantitiesOnly(effective) : effective
  return template === 'thermal'
    ? renderReceiptHtml(model, cur, resolved)
    : renderInvoiceA4Html(model, cur, resolved, template === 'a5' ? 'a5' : 'a4')
}

export function printModelWithTemplate(
  model: ReceiptModel,
  cur: CurrencyConfig,
  settings: ReceiptSettings,
  template: InvoiceTemplate,
  options?: {
    /**
     * مصدر إعدادات إعادة بناء المعاينة. لمستند يخص فرعاً غير النشط يجب
     * تمرير محلل فرع المستند؛ القراءة الافتراضية من الفرع النشط كانت
     * تستبدل هوية/تصميم المستند عند أول تحديث للمعاينة الحية.
     */
    resolveSettings?: () => ReceiptSettings
    /** مستند كميات فقط (سند التسليم بلا أسعار) — طبقة إخفاء فوق القالب المختار */
    hidePrices?: boolean
  },
): void {
  /* قاعدة المالك الموحدة في كل الأنشطة: أي طباعة مستند تفتح معاينة قبل
     الطباعة أولاً — إلا إذا اختار «طباعة مباشرة» (صامتة) فيخرج المستند
     فوراً بالقالب/الحجم المطلوب لهذه الطبعة. */
  const html = buildModelHtml(model, cur, settings, template, options)
  if (settings.silentPrint) {
    printHtml(html, { silent: true })
    return
  }
  openPrintPreview({
    html,
    wide: template !== 'thermal',
    title: template !== 'thermal' ? 'معاينة المستند قبل الطباعة' : 'معاينة الإيصال الحراري',
    rebuild: () => buildModelHtml(
      model,
      cur,
      options?.resolveSettings ? options.resolveSettings() : useAppStore.getState().receipt,
      template,
      options,
    ),
  })
}
