/**
 * خلفية الطباعة في كل قسم (طلب المالك 2026-12-06): «أضيف خلفية بها العلامة المائية
 * والترويسة والتذييل، ويمكن إضافة كل شيء بشكل منفصل… مثلا أضيف ترويسة وفي المقابل
 * أخفي بيانات شركتي لأنها موجودة في الترويسة».
 *
 *  • النواة: `resolvePrintBackground` تُبقي الصور الصالحة فقط وقيماً ضمن حدودها،
 *    والترويسة المصوَّرة تُخفي بيانات المنشأة افتراضياً، والتذييل يُخفي نصه.
 *  • المخزن: مكتبة عناصر الطباعة (إضافة/إعادة تسمية/حذف/حد 60) والرفض لغير الصور.
 *  • الطابعات: A4 يرسم الخلفية خلف المحتوى والترويسة/التذييل؛ الرول الحراري بلا خلفية
 *    وبترويسة/تذييل مصغَّرين؛ وإخفاء الهوية/نص التذييل كما ضُبط.
 *  • الواجهة: بطاقة «خلفية الطباعة» في إعدادات الطباعة (مستندات + تقارير)، الإدراج من
 *    المكتبة والإزالة، وحالة الصور في الإعدادات السريعة داخل أي مستند.
 *  • التقارير: «خلفية جاهزة مسبقاً في النظام» — صف خلفيات جاهزة بنقرة تُطبع خلف كل تقرير.
 *  • الطابعات المستقلة (إذن استلام المستودع · كشف حساب · كشف صنف · بوليصة · عقود · طبي…)
 *    تتبنّى الطبقة نفسها عبر `printBackgroundFragments` — بلا صور لا يتغير خرجها بحرف.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import {
  DEFAULT_RECEIPT_SETTINGS, thermalPrintSnapshot, PRINT_ASSET_KINDS, PRINT_ASSET_LIMITS, PRINT_ASSET_MAX_BYTES, PRINT_ASSET_LIBRARY_MAX_BYTES, fitPrintAssetLibrary,
  buildSimpleDocModel, clampPrintAssetNumber, resolvePrintBackground, validPrintAssetDataUrl, type ReceiptSettings,
} from '../src/core/receipt.ts'
import { printAssetNameFromFile } from '../src/ui/print/printAssetFile.ts'
import { PRINT_BACKGROUND_PRESETS, printBackgroundPresetId } from '../src/core/printBackgroundPresets.ts'
import { renderReportShell } from '../src/core/reportPrint.ts'
import { currentPrintBackground, printBackgroundFragments, registerPrintBackgroundProvider } from '../src/core/printBackgroundHtml.ts'
import { DEFAULT_WAREHOUSE_RECEIPT, buildWarehouseReceiptHtml } from '../src/core/warehouseReceipt.ts'
import { renderStatementHtml } from '../src/ui/print/printStatement.ts'
import { renderItemLedgerHtml } from '../src/ui/print/printItemLedger.ts'
import { buildModelHtml } from '../src/ui/print/printDoc.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { PrintSettingsPage } from '../src/ui/pages/PrintSettingsPage.tsx'
import { QuickPrintSettings } from '../src/ui/components/QuickPrintSettings.tsx'

const initial = useAppStore.getState()
const cur = { code: 'SAR', symbol: 'ر.س', decimals: 2 as const, name: '' }
const PNG = 'data:image/png;base64,' + 'AAAA'.repeat(30)
const JPEG = 'data:image/jpeg;base64,' + 'BBBB'.repeat(30)
const WEBP = 'data:image/webp;base64,' + 'CCCC'.repeat(30)
afterEach(() => { cleanup(); useAppStore.setState(initial, true) })

const base = (): ReceiptSettings => ({
  ...DEFAULT_RECEIPT_SETTINGS,
  shopName: 'مؤسسة تحكم', identityPhone: '0112223344', headerLines: ['العنوان: الرياض'],
  headerLineItems: [{ text: 'العنوان: الرياض', visible: true }], footerText: 'شكراً لزيارتكم', showFooter: true,
})
const model = (settings: ReceiptSettings) => buildSimpleDocModel({
  docTitle: 'فاتورة ضريبية', invoiceNumber: 'S-1', refCode: 'S-1', dateIso: '2026-12-06', partyLabel: 'شركة الأمل', paymentLabel: 'نقدي',
  rows: [{ nameAr: 'شاي', qty: 2, unitPriceMinor: 6000, totalMinor: 12000 }], totalMinor: 12000, paidMinor: 12000, settings,
})

describe('النواة — صلاحية الصور والحدود والتطبيع', () => {
  it('validPrintAssetDataUrl: PNG/JPEG/WebP فقط بصيغة data وضمن 1.5 ميغابايت — لا svg ولا روابط', () => {
    for (const ok of [PNG, JPEG, WEBP]) expect(validPrintAssetDataUrl(ok)).toBe(true)
    expect(validPrintAssetDataUrl('data:image/svg+xml;base64,AAAA')).toBe(false)
    expect(validPrintAssetDataUrl('https://example.com/head.png')).toBe(false)
    expect(validPrintAssetDataUrl('')).toBe(false)
    expect(validPrintAssetDataUrl(undefined)).toBe(false)
    expect(validPrintAssetDataUrl('data:image/png;base64,' + 'A'.repeat(PRINT_ASSET_MAX_BYTES))).toBe(false)
  })

  it('clampPrintAssetNumber: ضمن المدى، وغير المنتهي يسقط للافتراضي', () => {
    const { backgroundOpacity, headerImageHeightMm, footerImageHeightMm } = PRINT_ASSET_LIMITS
    expect(clampPrintAssetNumber(0, backgroundOpacity)).toBe(5)
    expect(clampPrintAssetNumber(250, backgroundOpacity)).toBe(100)
    expect(clampPrintAssetNumber('40', backgroundOpacity)).toBe(40)
    expect(clampPrintAssetNumber('abc', backgroundOpacity)).toBe(100)
    expect(clampPrintAssetNumber(NaN, headerImageHeightMm)).toBe(40)
    expect(clampPrintAssetNumber(10, headerImageHeightMm)).toBe(15)
    expect(clampPrintAssetNumber(500, footerImageHeightMm)).toBe(60)
    expect(clampPrintAssetNumber(undefined, footerImageHeightMm)).toBe(25)
    expect(PRINT_ASSET_KINDS).toEqual(['background', 'header', 'footer'])
  })

  it('fitPrintAssetLibrary: 61 ⇒ 60 (الأقدم يسقط)، وميزانية البايتات تُسقط الأقدم وتبقي الأحدث — فلا يفشل حفظ نسخة الويب بسقف localStorage', () => {
    const many = Array.from({ length: 61 }, (_, i) => ({ id: String(i), dataUrl: 'data:image/png;base64,' + 'A'.repeat(50) }))
    const fitted = fitPrintAssetLibrary(many)
    expect(fitted).toHaveLength(60); expect(fitted[0].id).toBe('1'); expect(fitted[59].id).toBe('60')
    const big = Array.from({ length: 6 }, (_, i) => ({ id: String(i), dataUrl: 'data:image/png;base64,' + 'A'.repeat(1_000_000) }))
    const fittedBig = fitPrintAssetLibrary(big)
    expect(fittedBig.reduce((sum, asset) => sum + asset.dataUrl.length, 0)).toBeLessThanOrEqual(PRINT_ASSET_LIBRARY_MAX_BYTES)
    /* 4 × 1,000,022 محرفاً > 4,000,000 ⇒ ثلاثة فقط (الأقدم يسقط) */
    expect(fittedBig.map((asset) => asset.id)).toEqual(['3', '4', '5'])
    /* عبر المخزن: 61 إضافة ⇒ 60 */
    for (let i = 0; i < 61; i++) useAppStore.getState().addPrintAsset({ kind: 'background', name: `خ${i}`, dataUrl: 'data:image/png;base64,' + 'B'.repeat(40) })
    expect(useAppStore.getState().printAssets).toHaveLength(60)
  })

  it('resolvePrintBackground: الصور غير الصالحة تُسقط، والقيم تُطبَّع، والإخفاء يتبع وجود الصورة', () => {
    expect(resolvePrintBackground(undefined)).toEqual({
      backgroundDataUrl: '', backgroundOpacity: 100, headerImageDataUrl: '', headerImageHeightMm: 40, headerImageHidesIdentity: false,
      footerImageDataUrl: '', footerImageHeightMm: 25, footerImageHidesFooterText: false,
    })
    const layer = resolvePrintBackground({
      backgroundDataUrl: PNG, backgroundOpacity: 300, headerImageDataUrl: 'https://x/h.png', headerImageHeightMm: 200,
      footerImageDataUrl: WEBP, footerImageHeightMm: 1, footerImageHidesFooterText: true,
    })
    expect(layer.backgroundDataUrl).toBe(PNG)
    expect(layer.backgroundOpacity).toBe(100)
    expect(layer.headerImageDataUrl).toBe('')
    expect(layer.headerImageHidesIdentity, 'بلا ترويسة مصوَّرة لا إخفاء').toBe(false)
    expect(layer.footerImageDataUrl).toBe(WEBP)
    expect(layer.footerImageHeightMm).toBe(8)
    expect(layer.footerImageHidesFooterText).toBe(true)
    /* الترويسة المصوَّرة تُخفي الهوية افتراضياً إلا إن عُطِّل ذلك صراحة */
    expect(resolvePrintBackground({ headerImageDataUrl: JPEG }).headerImageHidesIdentity).toBe(true)
    expect(resolvePrintBackground({ headerImageDataUrl: JPEG, headerImageHidesIdentity: false }).headerImageHidesIdentity).toBe(false)
    expect(resolvePrintBackground({ headerImageDataUrl: JPEG, headerImageHidesIdentity: false }).headerImageHeightMm).toBe(40)
    expect(resolvePrintBackground({ footerImageDataUrl: JPEG, footerImageHidesFooterText: false }).footerImageHidesFooterText).toBe(false)
  })

  it('printAssetNameFromFile: اسم الملف بلا امتداد، وإلا التسمية البديلة، وبحد 60 حرفاً', () => {
    expect(printAssetNameFromFile({ name: 'ترويسة-الشركة.png' } as File, 'ترويسة')).toBe('ترويسة-الشركة')
    expect(printAssetNameFromFile(undefined, 'ترويسة')).toBe('ترويسة')
    expect(printAssetNameFromFile({ name: '' } as File, 'تذييل')).toBe('تذييل')
    expect(printAssetNameFromFile({ name: 'x'.repeat(80) + '.jpg' } as File, 'خلفية')).toHaveLength(60)
  })
})

describe('المخزن — مكتبة عناصر الطباعة', () => {
  it('إضافة/إعادة تسمية/حذف، ورفض غير الصور والاسم الفارغ والنوع المجهول، والحد 60 عنصراً', () => {
    const app = useAppStore.getState()
    const asset = app.addPrintAsset({ kind: 'header', name: 'ترويسة الشركة', dataUrl: PNG })
    expect(asset.id).toBeTruthy()
    expect(useAppStore.getState().printAssets).toHaveLength(1)
    expect(() => app.addPrintAsset({ kind: 'svg' as never, name: 'x', dataUrl: PNG })).toThrow('نوع عنصر الطباعة')
    expect(() => app.addPrintAsset({ kind: 'header', name: '', dataUrl: PNG })).toThrow('اسم العنصر')
    expect(() => app.addPrintAsset({ kind: 'header', name: 'x', dataUrl: 'data:image/svg+xml;base64,AA' })).toThrow('غير صالحة')
    useAppStore.getState().renamePrintAsset(asset.id, '  الترويسة الرسمية  ')
    expect(useAppStore.getState().printAssets[0].name).toBe('الترويسة الرسمية')
    expect(() => useAppStore.getState().renamePrintAsset(asset.id, '   ')).toThrow('اسم العنصر')
    useAppStore.getState().deletePrintAsset(asset.id)
    expect(useAppStore.getState().printAssets).toHaveLength(0)
    for (let i = 0; i < 65; i++) useAppStore.getState().addPrintAsset({ kind: 'footer', name: `تذييل ${i}`, dataUrl: JPEG })
    expect(useAppStore.getState().printAssets).toHaveLength(60)
    expect(useAppStore.getState().printAssets[0].name).toBe('تذييل 5')
  })
})

describe('الطابعات — الخلفية خلف المحتوى، والترويسة/التذييل، والإخفاء', () => {
  it('A4: بلا صور لا عناصر طبقة؛ وبها تُرسم الخلفية بشفافيتها والترويسة بارتفاعها وتُخفى الهوية', () => {
    const plain = buildModelHtml(model(base()), cur, base(), 'a4')
    expect(plain).not.toContain('data-print-background')
    expect(plain).not.toContain('data-print-header-image')
    expect(plain).not.toContain('data-print-footer-image')
    expect(plain).toContain('مؤسسة تحكم')
    expect(plain).toContain('العنوان: الرياض')
    const s = base()
    const layered: ReceiptSettings = {
      ...s, backgroundDataUrl: PNG, backgroundOpacity: 35, headerImageDataUrl: JPEG, headerImageHeightMm: 55,
      footerImageDataUrl: WEBP, footerImageHeightMm: 30, logoDataUrl: 'data:image/png;base64,' + 'DDDD'.repeat(30), showLogo: true,
    }
    const html = buildModelHtml(model(layered), cur, layered, 'a4')
    expect(html).toContain('data-print-background')
    expect(html).toMatch(/data-print-background style="opacity:0\.35"/)
    expect(html).toContain(PNG)
    expect(html).toMatch(/data-print-header-image><img[^>]*style="max-height:55mm"/)
    expect(html).toContain(JPEG)
    expect(html).toMatch(/data-print-footer-image><img[^>]*style="max-height:30mm"/)
    expect(html).toContain(WEBP)
    /* الترويسة المصوَّرة تحمل الهوية ⇒ الاسم وسطوره والشعار لا تُكرَّر */
    expect(html, 'اسم المنشأة لم يُخفَ').not.toContain('مؤسسة تحكم')
    expect(html, 'سطور الهوية لم تُخفَ').not.toContain('العنوان: الرياض')
    expect(html, 'الشعار لم يُخفَ').not.toContain('DDDD')
    /* ونص التذييل يُخفى لأنه داخل الصورة، أما تعطيل الإخفاء فيُظهرهما */
    expect(html, 'نص التذييل لم يُخفَ').not.toContain('شكراً لزيارتكم')
    const shown: ReceiptSettings = { ...layered, headerImageHidesIdentity: false, footerImageHidesFooterText: false }
    const html2 = buildModelHtml(model(shown), cur, shown, 'a4')
    expect(html2).toContain('مؤسسة تحكم')
    expect(html2).toContain('العنوان: الرياض')
    expect(html2).toContain('DDDD')
    expect(html2).toContain('شكراً لزيارتكم')
    /* الصورة غير الصالحة (رابط) لا تُرسم ولا تُخفي شيئاً */
    const bad: ReceiptSettings = { ...s, headerImageDataUrl: 'https://x/h.png' }
    const html3 = buildModelHtml(model(bad), cur, bad, 'a4')
    expect(html3).not.toContain('data-print-header-image')
    expect(html3).toContain('مؤسسة تحكم')
  })

  it('«أضيف ترويسة وفي المقابل أخفي بيانات شركتي»: في كل قالب (thermal/a4/a5/tax/compact/delivery) وكل نمط تختفي الأسماء والسطور والشعار مع الترويسة المصوَّرة، وعكس المفتاح يُبقيها', () => {
    const count = (html: string, needle: string) => html.split(needle).length - 1
    const logo = 'data:image/png;base64,' + 'DDDD'.repeat(30)
    for (const template of ['thermal', 'a4', 'a5', 'tax', 'compact', 'delivery'] as const) for (const style of ['modern', 'classic', 'elegant', 'royal'] as const) {
      const withLogo: ReceiptSettings = { ...base(), a4Style: style, showLogo: true, logoDataUrl: logo }
      const hidden: ReceiptSettings = { ...withLogo, headerImageDataUrl: JPEG }
      const kept: ReceiptSettings = { ...withLogo, headerImageDataUrl: JPEG, headerImageHidesIdentity: false }
      const h1 = buildModelHtml(model(hidden), cur, hidden, template)
      const h2 = buildModelHtml(model(kept), cur, kept, template)
      expect(count(h1, 'مؤسسة تحكم'), `${template}/${style}: الاسم مخفي`).toBe(0)
      expect(count(h1, 'العنوان: الرياض'), `${template}/${style}: السطور مخفية`).toBe(0)
      expect(count(h1, logo), `${template}/${style}: الشعار مخفي`).toBe(0)
      expect(count(h2, 'مؤسسة تحكم'), `${template}/${style}: الاسم ظاهر`).toBe(1)
      expect(count(h2, 'العنوان: الرياض'), `${template}/${style}: السطور ظاهرة`).toBe(1)
      expect(count(h2, logo), `${template}/${style}: الشعار ظاهر`).toBe(1)
    }
  })

  it('A5 والقوالب الأخرى والرول الحراري: الرول بلا خلفية صفحة وبترويسة/تذييل 0.7×', () => {
    const s: ReceiptSettings = { ...base(), backgroundDataUrl: PNG, headerImageDataUrl: JPEG, headerImageHeightMm: 50, footerImageDataUrl: WEBP, footerImageHeightMm: 30 }
    for (const template of ['a5', 'tax', 'compact', 'elegant'] as const) {
      const html = buildModelHtml(model(s), cur, s, template as never)
      expect(html, `قالب ${template} بلا خلفية`).toContain('data-print-background')
      expect(html, `قالب ${template} بلا ترويسة`).toContain('data-print-header-image')
    }
    const thermal = buildModelHtml(model(s), cur, s, 'thermal')
    expect(thermal, 'الرول الحراري لا يطبع خلفية صفحة').not.toContain('data-print-background')
    expect(thermal).not.toContain(PNG)
    expect(thermal).toContain('data-print-header-image')
    /* رول 80: الارتفاع كما ضُبط؛ رول 58 (الضيق): 0.7× حتى لا تأكل الترويسة الصفحة */
    expect(thermal).toMatch(/data-print-header-image><img[^>]*max-height:50mm/)
    expect(thermal).toContain('data-print-footer-image')
    expect(thermal).toMatch(/data-print-footer-image><img[^>]*max-height:30mm/)
    const narrow = buildModelHtml(model(s), cur, { ...s, paperWidth: '58' }, 'thermal')
    expect(narrow).toMatch(/data-print-header-image><img[^>]*max-height:35mm/)
    expect(narrow).toMatch(/data-print-footer-image><img[^>]*max-height:21mm/)
    expect(narrow).not.toContain('data-print-background')
    expect(thermal, 'الهوية لم تُخفَ في الرول').not.toContain('مؤسسة تحكم')
    expect(thermal, 'نص التذييل لم يُخفَ في الرول').not.toContain('شكراً لزيارتكم')
  })
})

describe('الواجهة — بطاقة «خلفية الطباعة» والمكتبة والإعدادات السريعة', () => {
  it('صفحة إعدادات الطباعة: المحرر للمستندات بمكتبة واحدة وثلاث خانات، وللتقارير بلا مكتبة', () => {
    render(<MemoryRouter><PrintSettingsPage /></MemoryRouter>)
    const section = document.querySelector('[data-print-background-section]')
    expect(section, 'بطاقة خلفية الطباعة غائبة').toBeTruthy()
    expect(document.querySelectorAll('[data-print-assets]'), 'المكتبة يجب أن تظهر مرة واحدة').toHaveLength(1)
    expect(section!.querySelector('[data-print-background-editor="receipt"]'), 'محرر المستندات غائب').toBeTruthy()
    expect(section!.querySelector('[data-print-background-editor="report"]'), 'محرر التقارير غائب').toBeTruthy()
    expect(section!.querySelector('[data-print-background-editor="thermal"] [data-print-slot="background"]')).toBeNull()
    expect(section!.querySelector('[data-print-background-editor="thermal"] [data-print-slot="header"]')).toBeTruthy()
    for (const slot of PRINT_ASSET_KINDS) {
      expect(section!.querySelectorAll(`[data-print-slot="${slot}"]`), `خانة ${slot}`).toHaveLength(slot === 'background' ? 2 : 3)
    }
    /* الخانات فارغة افتراضياً ⇒ التحكمات (الظهور/الارتفاع/الإخفاء) لا تظهر إلا بعد وضع صورة */
    expect(section!.querySelector('[data-print-range="backgroundOpacity"]')).toBeNull()
    expect(section!.querySelector('[data-print-range="headerImageHeightMm"]')).toBeNull()
    expect(section!.querySelector('[data-print-toggle="headerImageHidesIdentity"]')).toBeNull()
    expect(section!.querySelector('[data-print-toggle="footerImageHidesFooterText"]')).toBeNull()
    for (const slot of PRINT_ASSET_KINDS) {
      expect(section!.querySelector(`[data-print-slot="${slot}"] [data-print-slot-upload="${slot}"]`), `زر رفع ${slot}`).toBeTruthy()
    }
  })

  it('التقارير: خلفيات جاهزة في النظام — نقرة تضعها في إعدادات التقارير وتُطبع خلف التقرير، و«بلا» تزيلها؛ ولا تُعرض للمستندات', () => {
    expect(PRINT_BACKGROUND_PRESETS.length).toBeGreaterThanOrEqual(6)
    for (const preset of PRINT_BACKGROUND_PRESETS) {
      expect(validPrintAssetDataUrl(preset.url), preset.id).toBe(true)
      expect(preset.url.startsWith('data:image/png;base64,'), preset.id).toBe(true)
      expect(printBackgroundPresetId(preset.url)).toBe(preset.id)
    }
    expect(printBackgroundPresetId('')).toBe('')
    expect(printBackgroundPresetId(PNG), 'صورة مرفوعة ليست خلفية جاهزة').toBe('')
    render(<MemoryRouter><PrintSettingsPage /></MemoryRouter>)
    const receipt = document.querySelector('[data-print-background-editor="receipt"]')!
    const report = document.querySelector('[data-print-background-editor="report"]')!
    expect(receipt.querySelector('[data-print-presets]'), 'المستندات: صورة من الجهاز فقط — لا صف خلفيات جاهزة').toBeNull()
    const presets = report.querySelector('[data-print-presets]')!
    expect(presets.querySelectorAll('button[data-print-preset]')).toHaveLength(PRINT_BACKGROUND_PRESETS.length + 1)
    expect(presets.querySelector('[data-print-preset=""]')!.getAttribute('aria-pressed')).toBe('true')
    const formal = PRINT_BACKGROUND_PRESETS.find((preset) => preset.id === 'formal')!
    fireEvent.click(presets.querySelector('[data-print-preset="formal"]')!)
    expect(useAppStore.getState().reportPrint.backgroundDataUrl).toBe(formal.url)
    expect(presets.querySelector('[data-print-preset="formal"]')!.getAttribute('aria-pressed')).toBe('true')
    expect(presets.querySelector('[data-print-preset=""]')!.getAttribute('aria-pressed')).toBe('false')
    expect(report.querySelector('[data-print-slot="background"] [data-print-slot-preview="background"]'), 'معاينة خانة الخلفية تحمل الخلفية الجاهزة').toBeTruthy()
    /* الطباعة: الخلفية الجاهزة خلف محتوى التقرير (ثابتة، خلف كل شيء، بظهور الخلفية) */
    const shell = { title: 'ميزان المراجعة', subtitle: 'ديسمبر 2026', companyName: 'مؤسسة تحكم', bodyHtml: '<p>الرصيد</p>' }
    const html = renderReportShell({ ...shell, settings: useAppStore.getState().reportPrint })
    expect(html).toContain(formal.url)
    expect(html).toMatch(/position:fixed;inset:0;z-index:-1;pointer-events:none;opacity:1"/)
    fireEvent.click(presets.querySelector('[data-print-preset=""]')!)
    expect(useAppStore.getState().reportPrint.backgroundDataUrl ?? '').toBe('')
    expect(renderReportShell({ ...shell, settings: useAppStore.getState().reportPrint })).not.toContain('position:fixed;inset:0')
  })

  it('الإدراج من المكتبة يضع الصورة في خانة القسم، والإزالة تفرغ الخانة وتبقي العنصر المحفوظ', () => {
    useAppStore.getState().addPrintAsset({ kind: 'header', name: 'ترويسة الشركة', dataUrl: JPEG })
    useAppStore.getState().addPrintAsset({ kind: 'background', name: 'علامة مائية', dataUrl: PNG })
    render(<MemoryRouter><PrintSettingsPage /></MemoryRouter>)
    const section0 = document.querySelector('[data-print-background-section]')!
    expect(section0.querySelectorAll('[data-print-asset]')).toHaveLength(2)
    /* الخلفية من قائمة خانة المستندات نفسها (من المكتبة…) */
    const bgSelect = section0.querySelector('[data-print-background-editor="receipt"] [data-print-slot="background"] select') as HTMLSelectElement
    fireEvent.change(bgSelect, { target: { value: useAppStore.getState().printAssets.find((a) => a.kind === 'background')!.id } })
    expect(useAppStore.getState().receipt.backgroundDataUrl).toBe(PNG)
    const section = document.querySelector('[data-print-background-section]')!
    expect(section.querySelector('[data-print-range="backgroundOpacity"]'), 'مفتاح ظهور الخلفية لم يظهر بعد وضعها').toBeTruthy()
    fireEvent.change(section.querySelector('[data-print-range="backgroundOpacity"]')!, { target: { value: '40' } })
    expect(useAppStore.getState().receipt.backgroundOpacity).toBe(40)
    fireEvent.click(section.querySelector('[data-print-slot="background"] [data-print-slot-remove="background"]')!)
    expect(useAppStore.getState().receipt.backgroundDataUrl).toBe('')
    expect(useAppStore.getState().printAssets, 'الإزالة من خانة لا تحذف من المكتبة').toHaveLength(2)
    expect(section.querySelector('[data-print-range="backgroundOpacity"]'), 'مفتاح الظهور يختفي بإزالة الخلفية').toBeNull()
    expect(section.querySelector('[data-print-asset]'), 'العنصر المحفوظ لا يظهر في المكتبة').toBeTruthy()
    fireEvent.click(document.querySelector('[data-print-asset-insert]')!)
    expect(useAppStore.getState().receipt.headerImageDataUrl).toBe(JPEG)
    expect(section.querySelector('[data-print-slot="header"] [data-print-slot-preview="header"]'), 'معاينة الترويسة لم تظهر').toBeTruthy()
    expect(section.querySelector('[data-print-toggle="headerImageHidesIdentity"]'), 'مفتاح إخفاء الهوية لم يظهر').toBeTruthy()
    const toggle = section.querySelector('[data-print-toggle="headerImageHidesIdentity"]') as HTMLInputElement
    expect(toggle.checked, 'الإخفاء مفعّل افتراضياً مع الترويسة').toBe(true)
    fireEvent.click(toggle)
    expect(useAppStore.getState().receipt.headerImageHidesIdentity).toBe(false)
    expect(section.querySelector('[data-print-range="headerImageHeightMm"]'), 'مفتاح ارتفاع الترويسة').toBeTruthy()
    fireEvent.change(section.querySelector('[data-print-range="headerImageHeightMm"]')!, { target: { value: '65' } })
    expect(useAppStore.getState().receipt.headerImageHeightMm).toBe(65)
    fireEvent.click(section.querySelector('[data-print-slot="header"] [data-print-slot-remove="header"]')!)
    expect(useAppStore.getState().receipt.headerImageDataUrl).toBe('')
    expect(useAppStore.getState().printAssets, 'الإزالة من خانة لا تحذف من المكتبة').toHaveLength(2)
    /* خانة التقرير: إدراج من القائمة المنسدلة للمكتبة */
    const reportSelect = section.querySelector('[data-print-background-editor="report"] [data-print-slot="header"] select') as HTMLSelectElement
    expect(reportSelect.disabled, 'مكتبة الترويسات فارغة فالقائمة معطّلة').toBe(false)
    fireEvent.change(reportSelect, { target: { value: useAppStore.getState().printAssets[0].id } })
    expect(useAppStore.getState().reportPrint.headerImageDataUrl).toBe(JPEG)
    /* التذييل في التقرير: من المكتبة ثم مفتاح الإخفاء والارتفاع */
    let footerAssetId = ''
    act(() => { footerAssetId = useAppStore.getState().addPrintAsset({ kind: 'footer', name: 'تذييل الشركة', dataUrl: WEBP }).id })
    const reportFooterSelect = document.querySelector('[data-print-background-editor="report"] [data-print-slot="footer"] select') as HTMLSelectElement
    expect(reportFooterSelect.disabled, 'قائمة المكتبة معطّلة رغم وجود تذييل محفوظ').toBe(false)
    fireEvent.change(reportFooterSelect, { target: { value: footerAssetId } })
    expect(useAppStore.getState().reportPrint.footerImageDataUrl).toBe(WEBP)
    const footerToggle = document.querySelector('[data-print-background-editor="report"] [data-print-toggle="footerImageHidesFooterText"]') as HTMLInputElement
    expect(footerToggle.checked, 'التذييل يُخفي نصه افتراضياً').toBe(true)
    fireEvent.click(footerToggle)
    expect(useAppStore.getState().reportPrint.footerImageHidesFooterText).toBe(false)
    fireEvent.change(document.querySelector('[data-print-background-editor="report"] [data-print-range="footerImageHeightMm"]')!, { target: { value: '45' } })
    expect(useAppStore.getState().reportPrint.footerImageHeightMm).toBe(45)
    /* حذف من المكتبة لا يمسّ ما أُدرج فعلاً في القسم */
    act(() => { fireEvent.click(document.querySelector(`[data-print-asset="${footerAssetId}"] button[aria-label^="حذف"]`)!) })
    expect(useAppStore.getState().printAssets.some((a) => a.id === footerAssetId)).toBe(false)
    expect(useAppStore.getState().reportPrint.footerImageDataUrl, 'حذف المكتبة مسّ ما أُدرج').toBe(WEBP)
  })

  it('الإعدادات السريعة داخل المستند (A4): حالة الصور الثلاث وإزالتها فوراً — والرول لا يعرضها', () => {
    const view = render(<QuickPrintSettings wide />)
    const strip = document.querySelector('[data-quick-printbg]')
    expect(strip, 'شريط صور الطباعة غائب').toBeTruthy()
    for (const slot of ['background', 'header', 'footer']) {
      expect(strip!.querySelector(`[data-quick-printbg-slot="${slot}"]`)!.getAttribute('data-quick-printbg-set')).toBe('0')
    }
    view.unmount()
    useAppStore.setState({ receipt: { ...useAppStore.getState().receipt, headerImageDataUrl: JPEG, footerImageDataUrl: WEBP } })
    const view2 = render(<QuickPrintSettings wide />)
    expect(document.querySelector('[data-quick-printbg-slot="header"]')!.getAttribute('data-quick-printbg-set')).toBe('1')
    expect(document.querySelector('[data-quick-printbg-slot="background"]')!.getAttribute('data-quick-printbg-set')).toBe('0')
    fireEvent.click(document.querySelector('[aria-label="إزالة الترويسة المصوَّرة"]')!)
    expect(useAppStore.getState().receipt.headerImageDataUrl).toBe('')
    expect(useAppStore.getState().receipt.footerImageDataUrl, 'إزالة الترويسة تمسّ التذييل').toBe(WEBP)
    view2.unmount()
    render(<QuickPrintSettings />)
    /* الرول الحراري: الشريط يعرض الترويسة/التذييل فقط (تُطبع فعلاً) — ولا خانة خلفية صفحة */
    const rollBar = document.querySelector('[data-quick-printbg]')!
    expect(rollBar, 'شريط الصور في وضع الرول').toBeTruthy()
    expect(rollBar.querySelector('[data-quick-printbg-slot="background"]'), 'الرول بلا خلفية صفحة').toBeNull()
    expect(rollBar.querySelector('[data-quick-printbg-slot="header"]'), 'حالة الترويسة في الرول').toBeTruthy()
    expect(rollBar.querySelector('[data-quick-printbg-slot="footer"]'), 'حالة التذييل في الرول').toBeTruthy()
    expect(rollBar.textContent).toContain('بلا خلفية صفحة')
  })
})

it('صور الرول في الفرع الجديد لا ترث ترويسة وتذييل الرئيسي', () => {
  const receipt = { ...base(), thermalPrint: { ...thermalPrintSnapshot(base()), headerImageDataUrl: JPEG, footerImageDataUrl: WEBP, footerText: 'تذييل خاص' } }
  useAppStore.setState({ receipt, baseReceipt: receipt })
  useAppStore.getState().setActiveBranchContext({ id: 84, nameAr: 'فرع جديد', isMain: false, warehouseId: 2 })
  expect(useAppStore.getState().receipt.thermalPrint?.headerImageDataUrl).toBe('')
  expect(useAppStore.getState().receipt.thermalPrint?.footerImageDataUrl).toBe('')
  expect(useAppStore.getState().receipt.thermalPrint?.footerText).not.toBe('تذييل خاص')
  useAppStore.getState().setActiveBranchContext(null)
  useAppStore.getState().removeBranchBusinessProfile(84)
})

describe('الطابعات المستقلة — «خلفية الطباعة في كل قسم»: إذن استلام المستودع وكشف الحساب وكشف الصنف', () => {
  const layer = { backgroundDataUrl: PNG, backgroundOpacity: 40, headerImageDataUrl: JPEG, headerImageHeightMm: 45, headerImageHidesIdentity: true, footerImageDataUrl: WEBP, footerImageHeightMm: 20, footerImageHidesFooterText: true }
  const wrDoc = (print?: typeof layer) => ({
    title: 'إذن استلام مستودع', docNumber: 'S-0001', dateLabel: '2026-12-06', partyLabel: 'شركة الأمل', branchLabel: 'الفرع الرئيسي', companyName: 'مؤسسة تحكم', userLabel: 'أحمد',
    lines: [{ nameAr: 'شاي', qty: 3, unit: 'علبة', code: 'TEA-1' }], settings: DEFAULT_WAREHOUSE_RECEIPT, ...(print ? { print } : {}),
  })
  const statement = (print?: typeof layer) => ({
    shopName: 'مؤسسة تحكم', headerLines: ['العنوان: الرياض'], title: 'كشف حساب عميل', partyName: 'شركة الأمل', partyDetails: ['جوال: 0500000000'],
    rows: [{ date: '2026-12-01', docLabel: 'فاتورة S-0001', debitMinor: 12000, creditMinor: 0, balanceMinor: 12000 }],
    debitLabel: 'مدين', creditLabel: 'دائن', balanceMeaning: ['مطلوب منه', 'رصيد له'] as [string, string], cur, ...(print ? { print } : {}),
  })

  it('printBackgroundFragments: بلا صور ⇒ مقاطع فارغة ولا إخفاء؛ وبها ⇒ الخلفية ثابتة خلف المحتوى والترويسة/التذييل بارتفاعيهما والإخفاء الافتراضي', () => {
    const empty = printBackgroundFragments(undefined)
    expect(empty).toEqual({ pageBackground: '', headerImage: '', footerImage: '', identityHidden: false, footerTextHidden: false, any: false })
    expect(printBackgroundFragments({ ...layer, backgroundDataUrl: 'https://evil.example/x.png' }).pageBackground).toBe('')
    const full = printBackgroundFragments(layer)
    expect(full.any).toBe(true)
    expect(full.pageBackground).toMatch(/data-print-background style="position:fixed;inset:0;z-index:-1;pointer-events:none;opacity:0\.4"/)
    expect(full.headerImage).toMatch(/data-print-header-image[^>]*><img[^>]*max-height:45mm/)
    expect(full.footerImage).toMatch(/data-print-footer-image[^>]*><img[^>]*max-height:20mm/)
    expect(full.identityHidden).toBe(true); expect(full.footerTextHidden).toBe(true)
    expect(printBackgroundFragments({ ...layer, headerImageHidesIdentity: false, footerImageHidesFooterText: false })).toMatchObject({ identityHidden: false, footerTextHidden: false })
    /* المزوّد: يسجّله المخزن (يقرأ receipt لحظة القراءة)؛ ويمكن تجاوزه مؤقتاً — ثم يُعاد تسجيل مزوّد المخزن نفسه */
    registerPrintBackgroundProvider(() => layer)
    expect(currentPrintBackground().backgroundDataUrl).toBe(PNG)
    registerPrintBackgroundProvider(() => resolvePrintBackground(useAppStore.getState().receipt))
    expect(currentPrintBackground().backgroundDataUrl).toBe('')
  })

  it('إذن استلام المستودع («إذن استلام» في قلب الطلب): بلا طبقة الخرج كما كان؛ وبها الخلفية والترويسة/التذييل وتُخفى ترويسة الفرع والملاحظة — وعكس المفتاح يُبقيها', () => {
    const plain = buildWarehouseReceiptHtml(wrDoc())
    expect(plain).not.toContain('data-print-background'); expect(plain).not.toContain('data-print-header-image'); expect(plain).not.toContain('data-print-footer-image')
    expect(plain).toContain('مؤسسة تحكم'); expect(plain).toContain('الفرع الرئيسي'); expect(plain).toContain('لا يحمل أي قيم مالية')
    const layered = buildWarehouseReceiptHtml(wrDoc(layer))
    expect(layered).toContain(PNG); expect(layered).toMatch(/position:fixed;inset:0;z-index:-1/)
    expect((layered.match(/data-print-header-image/g) ?? []).length, 'الترويسة في كل نسخة/صفحة').toBeGreaterThanOrEqual(1)
    expect(layered).toContain(JPEG); expect(layered).toContain('max-height:45mm')
    expect(layered).toContain(WEBP); expect(layered).toContain('max-height:20mm')
    expect(layered, 'الترويسة المصوَّرة تخفي ترويسة الفرع').not.toContain('مؤسسة تحكم')
    expect(layered, 'التذييل المصوَّر يخفي الملاحظة').not.toContain('لا يحمل أي قيم مالية')
    const kept = buildWarehouseReceiptHtml(wrDoc({ ...layer, headerImageHidesIdentity: false, footerImageHidesFooterText: false }))
    expect(kept).toContain('مؤسسة تحكم'); expect(kept).toContain('الفرع الرئيسي'); expect(kept).toContain('لا يحمل أي قيم مالية')
  })

  it('كشف الحساب وكشف الصنف (طابعات مستقلة): الطبقة تُطبَّق من وسيط صريح أو من مزوّد المخزن، وتخفي الاسم/السطور مع الترويسة المصوَّرة', () => {
    const plain = renderStatementHtml(statement())
    expect(plain).not.toContain('data-print-'); expect(plain).toContain('مؤسسة تحكم'); expect(plain).toContain('العنوان: الرياض')
    const layered = renderStatementHtml(statement(layer))
    expect(layered).toContain('data-print-background'); expect(layered).toContain(PNG)
    expect(layered).toContain('data-print-header-image'); expect(layered).toContain('data-print-footer-image')
    expect(layered, 'الاسم والسطور يختفيان مع الترويسة المصوَّرة').not.toContain('مؤسسة تحكم'); expect(layered).not.toContain('العنوان: الرياض')
    expect(layered).toContain('شركة الأمل'); expect(layered).toContain('المحاسب')
    /* من المزوّد (مسار الصفحات): useAppStore يسجّل مزوّداً يقرأ receipt */
    act(() => { useAppStore.setState({ receipt: { ...useAppStore.getState().receipt, backgroundDataUrl: PNG, headerImageDataUrl: JPEG } }) })
    expect(renderStatementHtml(statement())).toContain(PNG)
    expect(renderStatementHtml(statement())).not.toContain('مؤسسة تحكم')
    expect(renderItemLedgerHtml({ shopName: 'مؤسسة تحكم', headerLines: ['العنوان: الرياض'], itemName: 'شاي', itemDetails: ['SKU: TEA-1'], ledger: { openingQty: 0, rows: [], totalIn: 3, totalOut: 0, closingQty: 3 }, cur })).toContain('data-print-background')
    act(() => { useAppStore.setState({ receipt: { ...useAppStore.getState().receipt, backgroundDataUrl: '', headerImageDataUrl: '' } }) })
  })
})
