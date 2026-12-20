/**
 * بوابة «خلفية الطباعة» في كل قسم — طلب المالك 2026-12-06: «أضيف خلفية بها العلامة
 * المائية والترويسة والتذييل، ويمكن إضافة كل شيء بشكل منفصل… أضيف ترويسة وفي المقابل
 * أخفي بيانات شركتي لأنها موجودة في الترويسة» و«طباعة التقارير خلفية جاهزة مسبقاً في
 * النظام».
 *
 * تفحص النواة فعلياً (صلاحية الصور، التطبيع، الإخفاء الافتراضي، طباعة A4 والتقارير
 * بخلفية وبلاها) ثم تحرص نصياً على أن: كل قسم يطبع يمرّ بطبقة الخلفية نفسها (والرول
 * الحراري بلا خلفية صفحة)، والمكتبة محفوظة ومصفّاة عند الاستعادة، والفرع الجديد لا
 * يرث ترويسة/تذييل الرئيسي، والخلفيات الجاهزة للتقارير كلها ملفات موجودة في النظام،
 * والواجهة (البطاقة والخانات والإعدادات السريعة) موصولة.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { reporter } from './auditKit.mjs'
import {
  DEFAULT_RECEIPT_SETTINGS, PRINT_ASSET_KINDS, PRINT_ASSET_LIMITS, PRINT_ASSET_MAX_BYTES, PRINT_ASSET_LIBRARY_MAX_BYTES, PRINT_ASSET_LIBRARY_MAX_COUNT, fitPrintAssetLibrary,
  buildSimpleDocModel, clampPrintAssetNumber, resolvePrintBackground, validPrintAssetDataUrl,
} from '../src/core/receipt.ts'
import { DEFAULT_REPORT_PRINT, renderReportShell } from '../src/core/reportPrint.ts'
import { DEFAULT_WAREHOUSE_RECEIPT, buildWarehouseReceiptHtml } from '../src/core/warehouseReceipt.ts'
import { currentPrintBackground, printBackgroundFragments, registerPrintBackgroundProvider } from '../src/core/printBackgroundHtml.ts'
import { buildModelHtml } from '../src/ui/print/printDoc.ts'

const R = reporter('خلفية الطباعة — ثلاث خانات مستقلة ومكتبة وخلفيات جاهزة للتقارير')
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')
const receipt = read('core/receipt.ts')
const reportPrint = read('core/reportPrint.ts')
const presetsSrc = read('core/printBackgroundPresets.ts')
const lettersSrc = read('core/letterBackgrounds.ts')
const store = read('stores/app.store.ts')
const a4Print = read('ui/print/printInvoiceA4.ts')
const rollPrint = read('ui/print/printReceipt.ts')
const bgHtml = read('core/printBackgroundHtml.ts')
const warehouse = read('core/warehouseReceipt.ts')
const STANDALONE = ['printStatement', 'printItemLedger', 'printWaybill', 'printWarranty', 'printCarSale', 'printRentalContract', 'printProject', 'printSurvey', 'printCloseout', 'printPrescription', 'printPatientRecord', 'printExtract', 'printLabReport', 'printMaintenanceTicket']
const standalone = Object.fromEntries(STANDALONE.map((name) => [name, read(`ui/print/${name}.ts`)]))
const assetFile = read('ui/print/printAssetFile.ts')
const editor = read('ui/components/PrintBackgroundEditor.tsx')
const hook = read('ui/hooks/usePrintBackgroundLayer.ts')
const quick = read('ui/components/QuickPrintSettings.tsx')
const popup = read('ui/components/PrintSettingsPopup.tsx')
const page = read('ui/pages/PrintSettingsPage.tsx')

const PNG = 'data:image/png;base64,' + 'AAAA'.repeat(30)
const JPEG = 'data:image/jpeg;base64,' + 'BBBB'.repeat(30)
const WEBP = 'data:image/webp;base64,' + 'CCCC'.repeat(30)
const cur = { code: 'SAR', symbol: 'ر.س', decimals: 2, name: '' }
const base = () => ({ ...DEFAULT_RECEIPT_SETTINGS, shopName: 'مؤسسة تحكم', identityPhone: '0112223344', headerLines: ['العنوان: الرياض'], headerLineItems: [{ text: 'العنوان: الرياض', visible: true }], footerText: 'شكراً لزيارتكم', showFooter: true })
const model = (settings) => buildSimpleDocModel({
  docTitle: 'فاتورة ضريبية', invoiceNumber: 'S-1', refCode: 'S-1', dateIso: '2026-12-06', partyLabel: 'شركة الأمل', paymentLabel: 'نقدي',
  rows: [{ nameAr: 'شاي', qty: 2, unitPriceMinor: 6000, totalMinor: 12000 }], totalMinor: 12000, paidMinor: 12000, settings,
})

/* ─── النواة فعلياً ─── */
{
  assert.equal(validPrintAssetDataUrl(PNG), true); assert.equal(validPrintAssetDataUrl(JPEG), true); assert.equal(validPrintAssetDataUrl(WEBP), true)
  assert.equal(validPrintAssetDataUrl('data:image/svg+xml;base64,AAAA'), false, 'svg مرفوض (قابل للحقن)')
  assert.equal(validPrintAssetDataUrl('https://evil.example/x.png'), false, 'الروابط مرفوضة — الصور محلية فقط')
  assert.equal(validPrintAssetDataUrl('data:image/png;base64,' + 'A'.repeat(PRINT_ASSET_MAX_BYTES)), false, 'فوق 1.5 ميغابايت مرفوض')
  assert.equal(validPrintAssetDataUrl(''), false); assert.equal(validPrintAssetDataUrl(undefined), false); assert.equal(validPrintAssetDataUrl(42), false)
  assert.deepEqual(PRINT_ASSET_KINDS, ['background', 'header', 'footer'])
  assert.equal(clampPrintAssetNumber(0, PRINT_ASSET_LIMITS.backgroundOpacity), PRINT_ASSET_LIMITS.backgroundOpacity.min, 'تحت الحد ⇒ أدنى حد')
  assert.equal(clampPrintAssetNumber(500, PRINT_ASSET_LIMITS.backgroundOpacity), PRINT_ASSET_LIMITS.backgroundOpacity.max)
  assert.equal(clampPrintAssetNumber(NaN, PRINT_ASSET_LIMITS.headerImageHeightMm), PRINT_ASSET_LIMITS.headerImageHeightMm.fallback)
  const L = PRINT_ASSET_LIMITS
  assert.ok(L.backgroundOpacity.min < L.backgroundOpacity.max && L.headerImageHeightMm.min < L.headerImageHeightMm.max && L.footerImageHeightMm.min < L.footerImageHeightMm.max)
  R.ok('صلاحية الصور: PNG/JPEG/WebP فقط بصيغة data و≤1.5MB — لا svg ولا روابط؛ والقيم تُطبَّع ضمن حدودها')
}
{
  const none = resolvePrintBackground(null)
  assert.equal(none.backgroundDataUrl, ''); assert.equal(none.headerImageHidesIdentity, false, 'بلا ترويسة مصوَّرة لا إخفاء')
  assert.equal(none.footerImageHidesFooterText, false)
  const dflt = resolvePrintBackground({ headerImageDataUrl: JPEG, footerImageDataUrl: WEBP })
  assert.equal(dflt.headerImageHidesIdentity, true, 'الترويسة المصوَّرة تُخفي بيانات المنشأة افتراضياً (طلب المالك)')
  assert.equal(dflt.footerImageHidesFooterText, true, 'التذييل المصوَّر يُخفي نص التذييل افتراضياً')
  const kept = resolvePrintBackground({ headerImageDataUrl: JPEG, headerImageHidesIdentity: false, footerImageDataUrl: WEBP, footerImageHidesFooterText: false, backgroundDataUrl: 'https://evil.example/x.png' })
  assert.equal(kept.headerImageHidesIdentity, false, 'المالك يستطيع إبقاء بيانات المنشأة مع الترويسة المصوَّرة')
  assert.equal(kept.footerImageHidesFooterText, false)
  assert.equal(kept.backgroundDataUrl, '', 'الصورة غير الصالحة تُسقط')
  const bad = resolvePrintBackground({ headerImageDataUrl: 'data:image/svg+xml;base64,AAAA', headerImageHidesIdentity: undefined })
  assert.equal(bad.headerImageDataUrl, ''); assert.equal(bad.headerImageHidesIdentity, false, 'ترويسة غير صالحة ⇒ لا إخفاء')
  const clamped = resolvePrintBackground({ backgroundOpacity: 0, headerImageHeightMm: 999, footerImageHeightMm: -5 })
  assert.equal(clamped.backgroundOpacity, PRINT_ASSET_LIMITS.backgroundOpacity.min); assert.equal(clamped.headerImageHeightMm, PRINT_ASSET_LIMITS.headerImageHeightMm.max); assert.equal(clamped.footerImageHeightMm, PRINT_ASSET_LIMITS.footerImageHeightMm.min)
  R.ok('resolvePrintBackground: الإخفاء يتبع وجود الصورة (افتراضياً نعم، وعكسه محفوظ)، وغير الصالح يُسقط بلا أثر')
}
{
  const plain = buildModelHtml(model(base()), cur, base(), 'a4')
  assert.ok(!plain.includes('data-print-background') && !plain.includes('data-print-header-image') && !plain.includes('data-print-footer-image'), 'بلا صور لا عناصر طبقة')
  assert.ok(plain.includes('مؤسسة تحكم'), 'بلا ترويسة مصوَّرة اسم المنشأة ظاهر')
  const layered = { ...base(), backgroundDataUrl: PNG, backgroundOpacity: 35, headerImageDataUrl: JPEG, headerImageHeightMm: 55, footerImageDataUrl: WEBP, footerImageHeightMm: 30 }
  const html = buildModelHtml(model(layered), cur, layered, 'a4')
  assert.ok(html.includes('data-print-background') && html.includes(PNG) && /data-print-background style="opacity:0\.35"/.test(html), 'الخلفية بشفافيتها')
  assert.ok(html.includes('data-print-header-image') && html.includes(JPEG) && html.includes('max-height:55mm'), 'الترويسة المصوَّرة بارتفاعها')
  assert.ok(html.includes('data-print-footer-image') && html.includes(WEBP) && html.includes('max-height:30mm'), 'التذييل المصوَّر بارتفاعه')
  /* «أضيف ترويسة وفي المقابل أخفي بيانات شركتي» — في كل قالب وكل نمط: الاسم والسطور والشعار تختفي، وعكس المفتاح يُبقيها */
  const count = (h, needle) => h.split(needle).length - 1
  for (const template of ['thermal', 'a4', 'a5', 'tax', 'compact', 'delivery']) for (const style of ['modern', 'classic', 'elegant', 'royal']) {
    const withLogo = { ...base(), a4Style: style, showLogo: true, logoDataUrl: PNG }
    const hidden = { ...withLogo, headerImageDataUrl: JPEG }
    const kept = { ...withLogo, headerImageDataUrl: JPEG, headerImageHidesIdentity: false }
    const h1 = buildModelHtml(model(hidden), cur, hidden, template); const h2 = buildModelHtml(model(kept), cur, kept, template)
    assert.ok(count(h1, 'مؤسسة تحكم') === 0 && count(h1, 'العنوان: الرياض') === 0 && count(h1, PNG) === 0, `${template}/${style}: الترويسة المصوَّرة تخفي الاسم والسطور والشعار`)
    assert.ok(count(h2, 'مؤسسة تحكم') === 1 && count(h2, 'العنوان: الرياض') === 1 && count(h2, PNG) === 1, `${template}/${style}: عكس المفتاح يُبقي بيانات المنشأة`)
  }
  R.ok('طباعة A4 فعلياً: بلا صور لا طبقة؛ وبها الخلفية بشفافيتها والترويسة/التذييل بارتفاعيهما — وفي 6 قوالب × 4 أنماط تُخفي الترويسة المصوَّرة الاسم/السطور/الشعار وعكس المفتاح يُبقيها')
}
{
  const shell = { title: 'ميزان المراجعة', subtitle: 'ديسمبر 2026', companyName: 'مؤسسة تحكم', bodyHtml: '<p>الرصيد</p>' }
  const plain = renderReportShell({ ...shell, settings: DEFAULT_REPORT_PRINT })
  assert.ok(!plain.includes('position:fixed;inset:0;z-index:-1'), 'التقرير الافتراضي بلا خلفية')
  assert.ok(plain.includes('مؤسسة تحكم'), 'اسم المنشأة في ترويسة التقرير')
  const html = renderReportShell({ ...shell, settings: { ...DEFAULT_REPORT_PRINT, backgroundDataUrl: PNG, backgroundOpacity: 60, headerImageDataUrl: JPEG, footerImageDataUrl: WEBP } })
  assert.ok(html.includes(PNG) && /position:fixed;inset:0;z-index:-1;pointer-events:none;opacity:0\.6"/.test(html), 'خلفية التقرير ثابتة خلف المحتوى بظهورها')
  assert.ok(html.includes(JPEG) && html.includes(WEBP), 'الترويسة والتذييل المصوَّران في التقرير')
  assert.ok(!html.includes('مؤسسة تحكم'), 'الترويسة المصوَّرة تُخفي اسم المنشأة في التقرير (افتراضياً)')
  const explicit = renderReportShell({ ...shell, settings: { ...DEFAULT_REPORT_PRINT, headerImageDataUrl: JPEG, headerImageHidesIdentity: false } })
  assert.ok(explicit.includes('مؤسسة تحكم'), 'المالك يُبقي اسم المنشأة مع الترويسة المصوَّرة في التقرير')
  R.ok('طباعة التقارير فعلياً: الخلفية خلف المحتوى بظهورها، والترويسة/التذييل المصوَّران، وإخفاء الهوية افتراضياً وقابل للعكس')
}

/* ─── الخلفيات الجاهزة في النظام (للتقارير) ─── */
{
  const order = presetsSrc.match(/const PRESET_ORDER = \[([^\]]+)\] as const/s)
  assert.ok(order, 'printBackgroundPresets.ts: PRESET_ORDER')
  const ids = [...order[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1])
  assert.ok(ids.length >= 6, `خلفيات جاهزة كافية (${ids.length})`)
  assert.equal(new Set(ids).size, ids.length, 'لا تكرار في المعرّفات')
  for (const id of ids) {
    assert.ok(existsSync(new URL(`../src/assets/letter-backgrounds/${id}.png`, import.meta.url)), `ملف الخلفية الجاهزة ${id}.png موجود في النظام`)
    assert.ok(new RegExp(`\\b${id}\\b`).test(lettersSrc), `الخلفية ${id} من خلفيات الخطابات المسبقة نفسها`)
  }
  assert.ok(/export function printBackgroundPresetId\(dataUrl: unknown\): PrintBackgroundPresetId \| ''/.test(presetsSrc))
  assert.ok(/LETTER_BACKGROUND_IMAGES\[id\]/.test(presetsSrc) && /export const LETTER_BACKGROUND_IMAGES/.test(lettersSrc), 'الصور تُشارك من letterBackgrounds (لا تكرار للأصول)')
  assert.ok(/data-print-presets/.test(editor) && /\{target === 'report' && \(/.test(editor) && /PRINT_BACKGROUND_PRESETS\.map/.test(editor) && /set\(\{ backgroundDataUrl: preset\.url \}\)/.test(editor), 'صف الخلفيات الجاهزة في محرر التقارير فقط')
  R.ok(`خلفيات جاهزة في النظام للتقارير: ${ids.length} خلفيات (ملفاتها موجودة، من خلفيات الخطابات نفسها) — صف بنقرة في محرر التقارير فقط`)
}

/* ─── «في كل قسم»: الطابعات المستقلة تتبنّى الطبقة نفسها ─── */
{
  const empty = printBackgroundFragments(undefined)
  assert.deepEqual(empty, { pageBackground: '', headerImage: '', footerImage: '', identityHidden: false, footerTextHidden: false, any: false }, 'بلا صور ⇒ مقاطع فارغة (لا يتغير خرج أي طابعة)')
  const layer = { backgroundDataUrl: PNG, backgroundOpacity: 40, headerImageDataUrl: JPEG, headerImageHeightMm: 45, headerImageHidesIdentity: true, footerImageDataUrl: WEBP, footerImageHeightMm: 20, footerImageHidesFooterText: true }
  const full = printBackgroundFragments(layer)
  assert.ok(/data-print-background style="position:fixed;inset:0;z-index:-1;pointer-events:none;opacity:0\.4"/.test(full.pageBackground) && full.pageBackground.includes(PNG))
  assert.ok(/data-print-header-image[^>]*><img[^>]*max-height:45mm/.test(full.headerImage) && full.headerImage.includes(JPEG))
  assert.ok(/data-print-footer-image[^>]*><img[^>]*max-height:20mm/.test(full.footerImage) && full.footerImage.includes(WEBP))
  assert.equal(full.identityHidden, true); assert.equal(full.footerTextHidden, true)
  assert.equal(printBackgroundFragments({ ...layer, backgroundDataUrl: 'https://evil.example/x.png' }).pageBackground, '', 'المساعد يُطبَّع بنفسه')
  registerPrintBackgroundProvider(() => layer); assert.equal(currentPrintBackground().backgroundDataUrl, PNG, 'المزوّد يُقرأ لحظة القراءة')
  registerPrintBackgroundProvider(() => empty)
  /* إذن استلام المستودع — مصرَّح به في الطلب — فعلياً */
  const doc = (print) => ({ title: 'إذن استلام مستودع', docNumber: 'S-0001', dateLabel: '2026-12-06', partyLabel: 'شركة الأمل', branchLabel: 'الفرع الرئيسي', companyName: 'مؤسسة تحكم', userLabel: 'أحمد', lines: [{ nameAr: 'شاي', qty: 3, unit: 'علبة' }], settings: DEFAULT_WAREHOUSE_RECEIPT, ...(print ? { print } : {}) })
  const plainWr = buildWarehouseReceiptHtml(doc())
  assert.ok(!plainWr.includes('data-print-') && plainWr.includes('مؤسسة تحكم') && plainWr.includes('لا يحمل أي قيم مالية'), 'الإذن بلا طبقة كما كان')
  const layeredWr = buildWarehouseReceiptHtml(doc({ backgroundDataUrl: PNG, backgroundOpacity: 100, headerImageDataUrl: JPEG, headerImageHeightMm: 45, headerImageHidesIdentity: true, footerImageDataUrl: WEBP, footerImageHeightMm: 20, footerImageHidesFooterText: true }))
  assert.ok(layeredWr.includes('data-print-background') && layeredWr.includes(PNG) && layeredWr.includes('data-print-header-image') && layeredWr.includes('data-print-footer-image'), 'الإذن بالطبقة الثلاثة')
  assert.ok(!layeredWr.includes('مؤسسة تحكم') && !layeredWr.includes('الفرع الرئيسي'), 'الترويسة المصوَّرة تخفي ترويسة الفرع')
  assert.ok(!layeredWr.includes('لا يحمل أي قيم مالية'), 'التذييل المصوَّر يخفي الملاحظة')
  assert.ok(/print\?: PrintBackgroundLayer/.test(warehouse) && /printBackgroundFragments\(doc\.print \?\? undefined\)/.test(warehouse))
  assert.ok(/print: currentPrintBackground\(\)/.test(read('ui/print/previewWarehouseReceipt.ts')), 'قمع المعاينة يمرّر طبقة المستندات الحية')
  /* بقية الطابعات المستقلة: نصياً — كل واحدة تتبنّى المقاطع الثلاثة وبوابتي الإخفاء */
  for (const [name, src] of Object.entries(standalone)) {
    assert.ok(src.includes('printBackgroundFragments('), `${name}: يتبنّى المُساعِد`)
    assert.ok(src.includes('${pb.pageBackground}') && src.includes('${pb.headerImage}') && src.includes('${pb.footerImage}'), `${name}: المقاطع الثلاثة في الصفحة`)
    assert.ok(src.includes('pb.identityHidden'), `${name}: الترويسة المصوَّرة تخفي بيانات المنشأة`)
    assert.ok(/PrintBackgroundArg|print\?: PrintBackgroundLayer|resolvePrintBackground\(settings\)/.test(src), `${name}: الوسيط اختياري`)
  }
  assert.ok(/export function registerPrintBackgroundProvider/.test(bgHtml) && /registerPrintBackgroundProvider\(\(\) => resolvePrintBackground\(useAppStore\.getState\(\)\.receipt\)\)/.test(store), 'المخزن يسجّل مزوّد طبقة المستندات')
  /* الحراري والملصقات لا تتبنّى خلفية صفحة (تصميم): الرول له طبقته الخاصة بلا خلفية، والملصقات/المطبخ بلا طبقة */
  for (const name of ['printProLabels', 'printKitchen']) assert.ok(!read(`ui/print/${name}.ts`).includes('printBackgroundFragments('), `${name}: بلا طبقة`)
  assert.ok(!standalone.printMaintenanceTicket.split('export function renderTicketInvoiceHtml')[0].includes('pb.'), 'إيصال أمر الصيانة الحراري بلا طبقة')
  R.ok(`«في كل قسم»: إذن استلام المستودع فعلياً + ${STANDALONE.length} طابعة مستقلة (كشف حساب/صنف · بوليصة · ضمان · عقود · مشروع · حصر · إقفال · طبي · مستخلص · مختبر · صيانة) تتبنّى الطبقة نفسها عبر مُساعِد واحد ومزوّد المخزن؛ والملصقات والمطبخ والرول بلا خلفية صفحة`)
}

/* ─── المخزن ─── */
{
  assert.ok(/printAssets: PrintAsset\[\]/.test(store) && /addPrintAsset:/.test(store) && /deletePrintAsset:/.test(store) && /renamePrintAsset:/.test(store))
  assert.ok(/printAssets: fitPrintAssetLibrary\(\[\.\.\.s\.printAssets, asset\]\)/.test(store), 'المكتبة تُقيَّد عند الإضافة (عدد + ميزانية بايتات)')
  assert.ok(/fitPrintAssetLibrary\(state\.printAssets\.filter/.test(store), 'المكتبة تُقيَّد عند الاستعادة أيضاً')
  /* فعلياً: 61 عنصراً ⇒ 60 (الأقدم يسقط)؛ وميزانية البايتات تُسقط الأقدم حتى يبقى الأحدث وحده ثم يقبل */
  const many = Array.from({ length: 61 }, (_, i) => ({ dataUrl: 'data:image/png;base64,' + 'A'.repeat(50), id: String(i) }))
  const fitted = fitPrintAssetLibrary(many)
  assert.equal(fitted.length, PRINT_ASSET_LIBRARY_MAX_COUNT); assert.equal(fitted[fitted.length - 1].id, '60'); assert.equal(fitted[0].id, '1')
  const big = Array.from({ length: 6 }, (_, i) => ({ dataUrl: 'data:image/png;base64,' + 'A'.repeat(1_000_000), id: String(i) }))
  const fittedBig = fitPrintAssetLibrary(big)
  assert.ok(fittedBig.reduce((sum, a) => sum + a.dataUrl.length, 0) <= PRINT_ASSET_LIBRARY_MAX_BYTES && fittedBig[fittedBig.length - 1].id === '5' && fittedBig.length === 3, 'ميزانية البايتات تُسقط الأقدم وتبقي الأحدث')
  assert.ok(/state\.printAssets = Array\.isArray\(state\.printAssets\)[\s\S]{0,200}validPrintAssetDataUrl/.test(store), 'المكتبة تُصفّى عند الاستعادة (صور صالحة فقط)')
  const fnReceipt = store.match(/function sanitizedBranchReceipt\([\s\S]*?\n\}\n/)?.[0] ?? ''
  const fnReport = store.match(/function sanitizedBranchReportPrint\([\s\S]*?\n\}\n/)?.[0] ?? ''
  for (const [name, fn] of [['sanitizedBranchReceipt', fnReceipt], ['sanitizedBranchReportPrint', fnReport]]) {
    assert.ok(fn, name)
    const body = fn.slice(fn.indexOf('=> {') >= 0 ? fn.indexOf('=> {') : 0)
    assert.ok(/headerImageDataUrl: ''/.test(body) && /footerImageDataUrl: ''/.test(body), `${name}: الترويسة/التذييل المصوَّران لا ينتقلان للفرع الجديد`)
    assert.ok(!/backgroundDataUrl: ''/.test(body), `${name}: الخلفية عنصر تصميم يُنسخ`)
  }
  const partialize = store.slice(store.indexOf('partialize: (state) => {'), store.indexOf('onRehydrateStorage'))
  assert.ok(partialize.includes('...rest'), 'partialize تحفظ بقية الحالة')
  const excluded = partialize.match(/const \{([^}]+)\} = state/)?.[1] ?? ''
  assert.ok(excluded && !excluded.includes('printAssets'), 'المكتبة (printAssets) ليست من الحقول المستثناة من الحفظ ⇒ محفوظة')
  R.ok('المخزن: مكتبة عناصر الطباعة (حد 60 + ميزانية 4MB — الأقدم يسقط، تصفية عند الاستعادة، محفوظة) — والفرع الجديد لا يرث ترويسة/تذييل الرئيسي ويرث الخلفية')
}

/* ─── الطابعات ─── */
{
  for (const [name, src] of [['A4', a4Print], ['الرول', rollPrint], ['التقارير', reportPrint]]) {
    assert.ok(/resolvePrintBackground\(/.test(src), `${name}: يمرّ بطبقة الخلفية`)
    assert.ok(/headerImageHidesIdentity/.test(src) && /footerImageHidesFooterText/.test(src), `${name}: الإخفاء مطبَّق`)
    assert.ok(/headerImageHeightMm/.test(src) && /footerImageHeightMm/.test(src), `${name}: ارتفاع الترويسة/التذييل مضبوط`)
  }
  assert.ok(/data-print-background/.test(a4Print) && /data-print-header-image/.test(a4Print) && /data-print-footer-image/.test(a4Print))
  assert.ok(/function companyHidden\(/.test(a4Print) && /identityHidden/.test(a4Print), 'A4: الترويسة المصوَّرة تخفي الاسم/السطور/الشعار')
  assert.ok(/data-print-header-image/.test(rollPrint) && /data-print-footer-image/.test(rollPrint))
  assert.ok(!/data-print-background/.test(rollPrint), 'الرول الحراري بلا خلفية صفحة (تأكل الورق)')
  assert.ok(/const wide = paper === '80'/.test(rollPrint) && (rollPrint.match(/Math\.round\(layer\.(header|footer)ImageHeightMm \* 0\.7\)/g) ?? []).length === 2, 'الرول 58: الترويسة/التذييل 0.7× (لا تأكل الورق)')
  assert.ok(/position:fixed;inset:0;z-index:-1/.test(reportPrint), 'التقارير: الخلفية ثابتة خلف المحتوى')
  assert.ok(/webp|WEBP/.test(assetFile) && /1600/.test(assetFile), 'قراءة الملفات: تصغير ≤1600بكسل')
  R.ok('الطابعات: A4/A5 وكل الأنماط والتقارير تخلف المحتوى وتُخفي الهوية/نص التذييل؛ والرول الحراري بلا خلفية صفحة وبصور 0.7× على 58')
}

/* ─── الحقول والواجهة ─── */
{
  const receiptSettings = receipt.match(/export interface ReceiptSettings \{[\s\S]*?\n\}/)?.[0] ?? ''
  const reportSettings = reportPrint.match(/export interface ReportPrintSettings \{[\s\S]*?\n\}/)?.[0] ?? ''
  const fields = ['backgroundDataUrl', 'backgroundOpacity', 'headerImageDataUrl', 'headerImageHeightMm', 'headerImageHidesIdentity', 'footerImageDataUrl', 'footerImageHeightMm', 'footerImageHidesFooterText']
  for (const f of fields) {
    assert.ok(new RegExp(`${f}\\?:`).test(receiptSettings), `ReceiptSettings.${f} اختياري (توافق الملفات القديمة)`)
    assert.ok(new RegExp(`\\n  ${f}: `).test(reportSettings), `ReportPrintSettings.${f} إلزامي بdefault`)
    assert.ok(new RegExp(`\\n  ${f}: `).test(reportPrint.slice(reportPrint.indexOf('export const DEFAULT_REPORT_PRINT'))), `DEFAULT_REPORT_PRINT.${f}`)
  }
  assert.ok(/data-print-background-section/.test(page) && /<PrintBackgroundEditor target="receipt" \/>/.test(page) && /<PrintBackgroundEditor target="report" showLibrary=\{false\} \/>/.test(page), 'بطاقة «خلفية الطباعة»: محرر المستندات بمكتبة والتقارير بلا مكتبة')
  for (const marker of ['data-print-assets', 'data-print-asset-insert', 'data-print-slot=', 'data-print-slot-upload', 'data-print-slot-remove', 'data-print-range="backgroundOpacity"', 'data-print-range="headerImageHeightMm"', 'data-print-range="footerImageHeightMm"', 'data-print-toggle="headerImageHidesIdentity"', 'data-print-toggle="footerImageHidesFooterText"']) {
    assert.ok(editor.includes(marker), `PrintBackgroundEditor: ${marker}`)
  }
  assert.ok(/useAppStore/.test(hook) && /const layer: PrintBackgroundLayerValue = target !== 'report'/.test(hook) && /else if \(target === 'receipt'\) updateReceipt\(patch\)\s*else updateReportPrint\(patch\)/.test(hook), 'hook الطبقة يقرأ/يكتب القسمين بالخريطة نفسها')
  assert.ok(/usePrintBackgroundLayer\(wide \? 'receipt' : 'thermal'\)/.test(quick), 'الإعدادات السريعة تقرأ طبقة المستندات')
  assert.ok(/data-quick-printbg/.test(quick) && /bgSlots\.filter\(\(slot\) => wide \|\| slot\.key !== 'background'\)\.map/.test(quick), 'شريط «صور الطباعة» في الوضعين — وعلى الرول الترويسة/التذييل فقط (بلا خلفية صفحة)')
  for (const slot of ['background', 'header', 'footer']) assert.ok(quick.includes(`data-quick-printbg-slot=${slot}`) || quick.includes('data-quick-printbg-slot={slot.key}'), `QuickPrintSettings: خانة ${slot}`)
  assert.ok(/خلفية الطباعة/.test(popup), 'نافذة إعدادات الطباعة تذكر «خلفية الطباعة»')
  assert.ok(/accept="image\/png,image\/jpeg,image\/webp"/.test(editor), 'رفع PNG/JPEG/WebP فقط')
  R.ok('الحقول (اختيارية للمستندات، إلزامية بdefaults للتقارير) والواجهة: البطاقة والمكتبة والخانات والتحكمات والإعدادات السريعة (العريض فقط)')
}
R.done()
