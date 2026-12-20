/**
 * طباعة الإيصال الحراري — يبني HTML عربياً RTL بمقاس 80/58مم
 * ويطبعه عبر iframe مخفي (يعمل في المتصفح واليوم نفسه في قشرة Electron).
 *
 * أُعيد تصميم القالب (طلب المالك) ليحمل كل ما يجب أن يحمله إيصال احترافي:
 * شعار وترويسة، شريط عنوان المستند، بيانات الفاتورة (رقم/مرجع/تاريخ/كاشير/عميل/دفع)،
 * جدول أصناف مرقّم بسعر الوحدة والخصم والسيريالات، ثم كتلة إجماليات كاملة
 * (قبل الخصم، الخصم، الأساس، الضريبة، المستحق، المدفوع، المتبقي)، والمبلغ كتابةً،
 * وQR زاتكا، وباركود رقم الفاتورة، وتذييل مع ختم لحظة الطباعة.
 *
 * كل عنصر يحترم مفاتيح الإظهار/الإخفاء في إعدادات الطباعة — ومنها المفتاح الجديد
 * `showOperator` الذي يُظهر/يُخفي اسم من قام بالطباعة.
 */
import { invoiceHeaderLines, resolvePrintBackground, resolveThermalPrintSettings, type ReceiptModel, type ReceiptSettings } from '../../core/receipt.ts'
import type { CurrencyConfig } from '../../core/money.ts'
import { formatMinor } from '../../core/money.ts'
import { barcodeSvg } from '../../core/code128.ts'
import { amountInWords } from './printInvoiceA4.ts'
import { localDateTimeLabel, localIsoTimestamp } from '../../core/time.ts'
import { openPrintPreview } from '../components/printPreviewStore.ts'
import { captureReportShellRebuilder, captureReportShellKey, freshReportPrintSettings, safeLogoUrl } from '../../core/reportPrint.ts'

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** HTML كامل للإيصال — دالة خالصة (تُفحص في verify) */
export function renderReceiptHtml(model: ReceiptModel, cur: CurrencyConfig, sourceSettings: ReceiptSettings): string {
  const settings = resolveThermalPrintSettings(sourceSettings)
  // بعض النماذج تضم مرجع المستند قبل تذييل المنشأة؛ احتفظ به واستبدل التذييل وحده.
  const oldFooter = sourceSettings.footerText
  const footer = !sourceSettings.thermalPrint ? model.footerText
    : model.footerText === oldFooter ? settings.footerText
      : oldFooter && model.footerText.endsWith(' — ' + oldFooter)
        ? model.footerText.slice(0, -(oldFooter.length + 3)) + (settings.footerText ? ' — ' + settings.footerText : '')
        : !oldFooter ? [model.footerText, settings.footerText].filter(Boolean).join(' — ') : model.footerText
  const paper = settings.paperWidth
  const wide = paper === '80'
  /* طلب المالك: «تكبير الخط قليلاً في الفاتورة وجعله بولد» — الوضع الكبير
     (الافتراضي) يرفع كل المقاسات 1px ويعرّض النصوص الفرعية، و'عادي' يعيد
     المقاسات القديمة لمن يريد (إعداد سريع من المعاينة/النافذة المنبثقة). */
  const large = (settings.fontScale ?? 'large') === 'large'
  const fs = (px: number) => large ? px + 1 : px
  const w = wide ? '72mm' : '48mm'
  const fmt = (m: number) => formatMinor(m, cur, false)
  const showDisc = settings.showDiscount
  const rows = model.rows
    .map(
      (r, index) => `
      <tr>
        <td class="idx">${index + 1}</td>
        <td class="name">${esc(r.nameAr)}${showDisc && r.discountPercent ? `<span class="disc"> خصم ${r.discountPercent}٪</span>` : ''}
          <div class="sub">${settings.hidePrices ? esc(r.qtyLabel) : `${esc(r.qtyLabel)} × ${fmt(r.unitPriceMinor)}${r.vatPercent != null && r.vatPercent > 0 ? ` · ض. ${r.vatPercent}٪` : ''}`}</div>
          ${r.notes ? `<div class="sub">${esc(r.notes)}</div>` : ''}
          ${r.serials.length ? `<div class="sub" dir="ltr" style="text-align:right">${r.serials.map(esc).join(' · ')}</div>` : ''}
        </td>
        ${settings.hidePrices ? '' : `<td class="amt">${fmt(r.totalMinor)}</td>`}
      </tr>`,
    )
    .join('')

  /* خلفية الطباعة (طلب المالك 2026-12-06): على الرول الحراري تُطبع الترويسة والتذييل المصوَّران؛
     خلفية الصفحة للورق الثابت (A4/A5 والتقارير) فقط فلا معنى لها على رول بطول متغير.
     الترويسة المصوَّرة تحمل بيانات المنشأة فتُخفى (الشعار والاسم والسطور) ما لم يُعطَّل ذلك. */
  const layer = resolvePrintBackground(settings)
  const identityHidden = layer.headerImageHidesIdentity
  const logo = settings.showLogo && settings.logoDataUrl && !identityHidden
    ? `<div class="center"><img src="${esc(settings.logoDataUrl)}" alt="شعار" style="max-width:${wide ? '30mm' : '22mm'};max-height:16mm;object-fit:contain;"/></div>`
    : ''
  const headerImage = layer.headerImageDataUrl
    ? `<div class="center phead" data-print-header-image><img src="${safeLogoUrl(layer.headerImageDataUrl)}" alt="ترويسة" style="max-width:100%;max-height:${wide ? layer.headerImageHeightMm : Math.round(layer.headerImageHeightMm * 0.7)}mm;object-fit:contain;"/></div>`
    : ''
  const footerImage = layer.footerImageDataUrl
    ? `<div class="center pfoot" data-print-footer-image><img src="${safeLogoUrl(layer.footerImageDataUrl)}" alt="تذييل" style="max-width:100%;max-height:${wide ? layer.footerImageHeightMm : Math.round(layer.footerImageHeightMm * 0.7)}mm;object-fit:contain;"/></div>`
    : ''
  /* خانات توقيع خاصة بالمستند (سند التسليم) — الاسم والتوقيع المرسوم */
  const signatureBlocks = settings.showSignatures && model.signatureBlocks?.length
    ? `<div class="sigblocks">${model.signatureBlocks.map((block) => {
        const image = safeLogoUrl(block.dataUrl)
        return `<div class="sigblock"><div class="sigrole">${esc(block.role)}</div><div class="sigbox" data-signature-box>${image ? `<img src="${image}" alt="توقيع"/>` : ''}</div><div class="sigcap">${block.caption ? esc(block.caption) : '&nbsp;'}</div></div>`
      }).join('')}</div>`
    : ''

  /** سطر «مفتاح … قيمة» — النقاط الفاصلة تجعل الإيصال مقروءاً على الرول */
  const kv = (label: string, value: string) => `<div class="kv"><span class="k">${label}</span><span class="v">${value}</span></div>`
  const info: string[] = []
  info.push(kv(model.documentary ? 'رقم المستند' : 'رقم الفاتورة', `<b>${esc(model.invoiceNumber)}</b>`))
  if (model.refCode) info.push(kv('مرجع التتبع', `<b dir="ltr">${esc(model.refCode)}</b>`))
  if (settings.showDate) info.push(kv('التاريخ والوقت', esc(model.dateLabel)))
  if (settings.showCustomer) info.push(kv('العميل', `${esc(model.customerName)}${(model.thermalCustomerLines === undefined ? model.customerLines ?? [] : settings.showCustomerDetails ? model.thermalCustomerLines : []).map((line) => `<div class="cl">${esc(line)}</div>`).join('')}`))
  if (settings.showPayment && model.paymentLabel.trim()) info.push(kv('طريقة الدفع', esc(model.paymentLabel)))
  for (const row of model.meta ?? []) if (row.value.trim()) info.push(kv(esc(row.label), esc(row.value)))
  // اسم القائم بالطباعة — يظهر ما لم يُطفأ من إعدادات الطباعة (طلب المالك)
  const showOperator = settings.showOperator !== false
  const operatorRow = showOperator && model.operatorName?.trim()
    ? `<div class="kv"><span class="k op">طبع بواسطة: ${esc(model.operatorName.trim())}</span></div>`
    : ''

  const totals: string[] = []
  // مستند كميات فقط (إذن/سند تسليم بلا أسعار): صف العدادات وحده — لا خصم ولا ضريبة ولا مستحق
  const hidePrices = Boolean(settings.hidePrices)
  if (settings.showItemCounts) totals.push(kv('عدد الأصناف / القطع', `${model.itemCount} / ${model.totalQty}`))
  if (model.discountMinor > 0 && showDisc && !hidePrices) {
    totals.push(kv('الإجمالي قبل الخصم', fmt(model.grossMinor)))
    totals.push(kv('إجمالي الخصم', `-${fmt(model.discountMinor)}`))
  }
  const displayedTaxLabel = sourceSettings.thermalPrint ? (settings.showTaxSummary ? (model.taxLabelWhenVisible ?? model.taxLabel) : null) : model.taxLabel
  if (displayedTaxLabel && !hidePrices) {
    if (model.taxBaseMinor > 0) totals.push(kv(esc(model.taxBaseLabel ?? 'الأساس الخاضع للضريبة'), fmt(model.taxBaseMinor)))
    totals.push(kv(esc(displayedTaxLabel), fmt(model.taxMinor)))
    /* نفس منطق A4: مبالغ على حساب العميل بلا ضريبة تُعرض صراحةً ليُجمع المستند */
    const nonTaxableMinor = model.totalMinor - model.taxBaseMinor - model.taxMinor
    if (nonTaxableMinor > 0) totals.push(kv('مبالغ غير خاضعة للضريبة (على حساب العميل)', fmt(nonTaxableMinor)))
  }

  /* مستند توثيقي (سند التسليم): لا مدفوع ولا متبقٍ — لا ذمة على العميل */
  const payments = !model.documentary && (model.remainingMinor > 0 || model.paidMinor !== model.totalMinor)
    ? `${kv('المدفوع', fmt(model.paidMinor))}${kv('المتبقي (آجل)', `<b>${fmt(model.remainingMinor)} ${esc(cur.symbol)}</b>`)}`
    : ''

  const words = settings.showWords && model.totalMinor > 0 && !model.documentary
    ? `<div class="words">المبلغ كتابةً: ${esc(amountInWords(model.totalMinor, cur))}</div>`
    : ''

  const qr = model.qrDataUrl
    ? `<div class="center" style="margin-top:2mm"><img src="${esc(model.qrDataUrl)}" alt="الرمز الضريبي" style="width:${wide ? '26mm' : '20mm'};height:auto"/></div>`
    : ''

  // باركود رقم الفاتورة — يسهّل استرجاعها بالماسح عند المرتجع أو الاستفسار
  const barcode = (() => {
    if (!/^[\x20-\x7E]+$/.test(model.invoiceNumber)) return ''
    try {
      return `<div class="center barcode">${barcodeSvg(model.invoiceNumber, wide ? 28 : 22, 1)}<div class="bc">${esc(model.invoiceNumber)}</div></div>`
    } catch { return '' }
  })()

  /* ختم الطباعة بساعة الجهاز (الإيصال ورقة محلية، لا مستند ZATCA) */
  const printedAt = localDateTimeLabel(localIsoTimestamp())

  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<style>
  @page { size: ${w} auto; margin: 0; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  /* بلاغ المالك: «الخطوط الصغيرة الفرعية لا تُطبع بوضوح».
     رؤوس الطابعات الحرارية 203dpi أحادية اللون: الرمادي يتفكك والخط تحت 10px
     يتشوّه. لذلك: **كل النصوص سوداء صريحة** (لا #333)، وأصغر مقاس 10.5px،
     وأوزان لا تقل عن 600 للنص الفرعي، مع منع المتصفح من تفتيح الألوان. */
  body {
    width: ${w}; font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif; color: #000; padding: 2mm 1mm;
    -webkit-print-color-adjust: exact; print-color-adjust: exact; text-rendering: geometricPrecision;
    font-weight: 700; line-height: 1.45; -webkit-font-smoothing: none;
  }
  .center { text-align: center; }
  .shop { font-size: ${fs(wide ? 17 : 15)}px; font-weight: 900; letter-spacing: -0.2px; }
  .hdr { font-size: ${fs(wide ? 11.5 : 11)}px; font-weight: 700; }
  .title { margin: 1.5mm 0; padding: 1.2mm 0; background: #000; color: #fff; text-align: center; font-size: ${fs(wide ? 13 : 12)}px; font-weight: 900; letter-spacing: 0.5px; }
  .kv { display: flex; justify-content: space-between; gap: 2mm; font-size: ${fs(wide ? 11.5 : 11)}px; padding: 0.35mm 0; font-weight: 700; }
  .kv .k { color: #000; white-space: nowrap; }
  .kv .k.op { font-weight: 800; color: #000; }
  .kv .v { text-align: left; font-weight: 800; }
  .cl { font-size: 9.5px; font-weight: 600; line-height: 1.35; margin-top: 1px; }
  hr { border: none; border-top: 1px dashed #000; margin: 1.5mm 0; }
  table { width: 100%; border-collapse: collapse; font-size: ${fs(wide ? 12 : 11.5)}px; }
  thead td { font-size: ${fs(wide ? 11 : 10.5)}px; font-weight: 900; color: #000; border-bottom: 1.4px solid #000; padding-bottom: 0.7mm; }
  td { padding: 0.9mm 0; vertical-align: top; color: #000; }
  .idx { width: 5.5mm; text-align: center; font-size: ${fs(wide ? 11 : 10.5)}px; font-weight: 800; color: #000; }
  .name { font-weight: 800; }
  .sub { font-size: ${fs(wide ? 11 : 10.5)}px; font-weight: 700; color: #000; }
  .disc { font-size: ${fs(wide ? 11 : 10.5)}px; font-weight: 700; color: #000; }
  .amt { text-align: left; font-weight: 900; white-space: nowrap; padding-right: 2mm; }
  .tot { display: flex; justify-content: space-between; font-size: ${fs(wide ? 11.5 : 11)}px; padding: 0.45mm 0; font-weight: 700; }
  .grand { font-size: ${fs(wide ? 17 : 15)}px; font-weight: 900; display: flex; justify-content: space-between; align-items: center; margin: 1mm 0; padding: 1.2mm 1.5mm; border: 2.2px solid #000; }
  .words { font-size: ${fs(wide ? 11 : 10.5)}px; font-weight: 700; text-align: center; margin-top: 1mm; line-height: 1.5; }
  .barcode { margin-top: 2mm; }
  .barcode svg { max-width: 100%; height: auto; }
  .bc { font-size: ${fs(wide ? 11 : 10.5)}px; font-weight: 800; letter-spacing: 1px; }
  .foot { text-align: center; font-size: ${fs(wide ? 11.5 : 11)}px; margin-top: 2mm; font-weight: 800; }
  .stamp { text-align: center; font-size: ${fs(wide ? 11 : 10.5)}px; font-weight: 700; color: #000; margin-top: 1.5mm; }
  .phead { margin: 0 0 1.5mm; } .pfoot { margin-top: 1.5mm; }
  /* خانات التوقيع الخاصة (سند التسليم): صف واحد بصندوق ثابت الارتفاع لكل خانة — الموقّعة والفارغة متساويتان */
  .sigblocks { display: flex; gap: 3mm; margin-top: 4mm; font-size: ${fs(wide ? 11.5 : 11)}px; font-weight: 800; }
  .sigblock { flex: 1 1 0; min-width: 0; text-align: center; }
  .sigrole { font-weight: 900; }
  .sigbox { height: ${wide ? '16mm' : '13mm'}; margin-top: 2mm; border: 1.5px solid #000; border-radius: 2mm; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  .sigbox img { max-width: 92%; max-height: 90%; object-fit: contain; }
  .sigcap { font-size: ${fs(wide ? 12 : 11)}px; font-weight: 700; margin-top: 1.5mm; min-height: 1.3em; }
${large ? `
  /* وضع الخط الكبير: النصوص الفرعية والرؤوس تُعرَّض أيضاً */
  .hdr,.kv,.kv .k,.kv .v,.sub,.disc,.tot,.words,.stamp,.bc,.idx,.bc { font-weight: 800; }
  .shop,.title,.grand,.amt,thead td,.foot { font-weight: 900; }
` : ''}
</style></head><body>
  ${headerImage}
  ${logo}
  ${settings.showCompanyName === false || identityHidden ? '' : `<div class="center shop">${esc(model.shopName)}</div>`}
  ${identityHidden ? '' : invoiceHeaderLines(model, settings).map((l) => `<div class="center hdr">${esc(l)}</div>`).join('')}
  <div class="title">${esc(model.docTitle ?? 'فاتورة مبيعات')}</div>
  ${info.join('')}
  ${operatorRow}
  <hr>
  <table>
    <thead><tr><td class="idx">#</td><td>${hidePrices ? 'الصنف — الكمية' : 'الصنف — الكمية × السعر'}</td>${hidePrices ? '' : '<td class="amt">الإجمالي</td>'}</tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <hr>
  ${totals.join('')}
  ${hidePrices ? '' : `<div class="grand"><span>${model.documentary ? 'قيمة البضاعة المُسلَّمة' : 'الإجمالي المستحق'}</span><span>${fmt(model.totalMinor)} ${esc(cur.symbol)}</span></div>`}
  ${hidePrices ? '' : payments}
  ${hidePrices ? '' : words}
  ${qr}
  ${barcode}
  ${signatureBlocks}
  ${settings.showFooter && footer.trim() && !layer.footerImageHidesFooterText ? `<hr><div class="foot">${esc(footer)}</div>` : ''}
  ${footerImage}
  <div class="stamp">تمت الطباعة: ${esc(printedAt)}</div>
</body></html>`
}

/** يطبع HTML عبر iframe مخفي ثم يزيله */
/**
 * الطباعة الصامتة (طلب المالك): عندما يكون مفتاح «طباعة مباشرة» مفعّلاً نطبع
 * بلا مربع حوار حيثما يسمح المتصفح/الغلاف (Electron)، وإلا نفتح الحوار كالمعتاد.
 * المتصفح لا يسمح بإلغاء الحوار، لذلك نمرّر النية عبر خاصية على النافذة ليستعملها
 * غلاف سطح المكتب (webContents.print({ silent: true })).
 */
/**
 * §102 (تعدد الطابعات): خيار `printerName` يوجه النسخة إلى طابعة باسمها —
 * يعمل في نسخة EXE عبر جسر `shopsysPrint(html, silent, printerName)` (Electron:
 * webContents.print بـ deviceName). في المتصفح لا وجود للجسر فيسقط إلى حوار
 * النظام كالعادة — لا ادعاء قدرة لا يملكها المتصفح.
 */
export interface PrintHtmlPreview {
  /** عنوان نافذة المعاينة (مثل «معاينة ميزان المراجعة») */
  title?: string
  /**
   * إعادة بناء HTML لحظة تغيير إعدادات الطباعة — معاينة حيّة.
   * إن غابت يُعاد استخدام نفس HTML عند أي تحديث للإعدادات.
   */
  rebuild?: () => string
}

export function printHtml(
  html: string,
  options?: {
    silent?: boolean
    printerName?: string
    preview?: PrintHtmlPreview
    /** داخلي: الاستدعاء جاء من زر «طباعة» داخل نافذة المعاينة نفسها */
    fromPreview?: boolean
  },
): void {
  /* طلب المالك 2026-10-27: «عند طلب طباعة أي تقرير أعطني معاينة له وبها زر طباعة».
     أي تقرير مبني بالغلاف الموحد renderReportShell يحمل <div class="rp-body">
     ⇒ يُفتح تلقائياً في نافذة المعاينة الحية (زر طباعة + إعدادات سريعة) بدل
     iframe مخفي يطبع فوراً. الفواتير والإيصالات الحرارية لا تحمل الوسم فتبقى
     كما هي. زر الطباعة داخل المعاينة يمرّر fromPreview فيصل للطباعة الحقيقية
     أدناه بلا حلقة لا نهائية. */
  /* الجولة السابعة: الطباعة الصامتة/إلى طابعة مسماة طلب **تنفيذ** لا معاينة
     — كانت تمرّ على شرط `isUnifiedReport` فتُفتح نافذة معاينة بدل الطباعة
     (مثلاً «طباعة تجريبية» أو طباعة تقارير آلية). */
  const directPrint = Boolean(options?.silent || options?.printerName)
  const explicitPreview = directPrint ? undefined : options?.preview
  const isUnifiedReport = !directPrint && !explicitPreview && !options?.fromPreview && html.includes('class="rp-body"')
  if (explicitPreview || isUnifiedReport) {
    const match = /<title>([^<]*)<\/title>/.exec(html)
    /* معاينة حيّة لكل تقارير renderReportShell: إن لم يمرّر المستدعي
       `rebuild` خاصاً به نُعد بناء الغلاف من وسيطاته الأصلية بإعدادات
       التقارير الحالية (سجّلها reportPrint وقت التوليد). كان تغيير الإعدادات
       أثناء فتح المعاينة بلا أي أثر على العشرات من التقارير. */
    const rebuildShell = captureReportShellRebuilder(html)
    const rebuild = explicitPreview?.rebuild ?? (() => {
      const settings = freshReportPrintSettings()
      return settings && rebuildShell ? rebuildShell(settings) : html
    })
    openPrintPreview({
      html,
      wide: true,
      ...(html.includes('class="rp-body"') && rebuildShell ? { settingsKind: 'report' as const, reportKey: captureReportShellKey(html) ?? undefined } : {}),
      title: explicitPreview?.title ?? (match ? `معاينة ${match[1]} قبل الطباعة` : 'معاينة التقرير قبل الطباعة'),
      rebuild,
    })
    return
  }
  const bridge = (globalThis as { shopsysPrint?: (html: string, silent: boolean, printerName?: string) => void }).shopsysPrint
  /* الطباعة المباشرة (صامتة أو إلى طابعة مسماة) متاحة فقط عبر جسر EXE */
  if (typeof bridge === 'function' && (options?.silent || options?.printerName)) {
    bridge(html, options.silent ?? true, options.printerName || undefined)
    return
  }
  const frame = document.createElement('iframe')
  /* §الأمان الجولة السابعة: iframe الطباعة كان غير محصّن، فأي HTML يحوي
     سكربتاً/معالج حدث (من بيانات مستخدم في تقرير) ينفّذ بأصل التطبيق
     كاملاً بمجرد الضغط على زر «طباعة» داخل المعاينة. allow-same-origin
     يُبقي contentDocument متاحاً لـ doc.write، وallow-modals يسمح بـ
     contentWindow.print()، وبغياب صلاحية التشغيل تُعطَّل كل سكربتات الورقة. */
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals')
  frame.style.position = 'fixed'
  frame.style.left = '-9999px'
  frame.style.width = '0'
  frame.style.height = '0'
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  if (!doc) {
    /* احتياط توافقي: إن منع متصفحٌ الوصول لـ contentDocument رغم
       allow-same-origin، يبقى srcdoc يعرض الورقة داخل نفس الحصانة. */
    frame.srcdoc = html
  } else {
    doc.open()
    doc.write(html)
    doc.close()
  }
  let printed = false
  const doPrint = () => {
    if (printed) return
    printed = true
    try {
      frame.contentWindow?.focus()
      frame.contentWindow?.print()
    } catch { /* تجاهل */ }
    setTimeout(() => frame.remove(), 3000)
  }
  frame.onload = doPrint
  // احتياط لو أطلق onload قبل التسجيل — مهلة تكفي تحميل الخط
  setTimeout(doPrint, 400)
}

/**
 * §102: تعداد طابعات النظام — متاح في نسخة EXE فقط عبر جسر `shopsysPrinters`
 * (Electron: webContents.getPrinters()). في المتصفح يرجع [] دائماً —
 * المتصفح تقنياً لا يرى طابعات الجهاز، والواجهة تشرح ذلك بدل اصطناع قائمة.
 */
export async function listSystemPrinters(): Promise<string[]> {
  const bridge = (globalThis as { shopsysPrinters?: () => Promise<unknown> }).shopsysPrinters
  if (typeof bridge !== 'function') return []
  try {
    const list = await bridge()
    return Array.isArray(list) ? list.filter((name): name is string => typeof name === 'string' && name.length > 0) : []
  } catch {
    return []
  }
}

/**
 * §102: طباعة نسخة على مسارها — إن كان للمسار طابعة مسماة وجهناها إليها،
 * وإلا سقطت إلى الطابعة الافتراضية في EXE أو حوار المتصفح.
 */
export function printToRoute(html: string, profile: { printerName: string }, opts?: { silent?: boolean }): void {
  printHtml(html, { silent: opts?.silent ?? true, printerName: profile.printerName || undefined })
}
