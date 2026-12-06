/* بوابة ② عقد المستند الذاتي: إظهار/إخفاء كل بند من بنود الترويسة (طلب المالك 2026-12-06)
   — سطور المنشأة الحرة بمفتاح كل سطر، بنود الهوية المولّدة بمفتاح كل بند، اسم المنشأة،
   وبنود بيانات العميل. المستند المطبوع يجب أن يطابق ما اختاره المالك بنداً بنداً في كل قالب،
   وإعدادات قديمة بلا مفاتيح = كل شيء ظاهر كما كان. */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { reporter } from './auditKit.mjs'
import { A4_STYLES, DEFAULT_RECEIPT_SETTINGS, buildSimpleDocModel, headerLineItemsOf, visibleHeaderLines, CUSTOMER_FIELD_KEYS, IDENTITY_HEADER_KEYS } from '../src/core/receipt.ts'
import { documentCustomerLines, invoiceCustomerLines } from '../src/core/customerProfile.ts'
import { renderInvoiceA4Html } from '../src/ui/print/printInvoiceA4.ts'
import { renderReceiptHtml } from '../src/ui/print/printReceipt.ts'
import { buildModelHtml } from '../src/ui/print/printDoc.ts'

const R = reporter('② إظهار/إخفاء كل بند من بنود الترويسة')
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')
const cur = { code: 'SAR', symbol: 'ر.س', decimals: 2, name: '' }
const items = [{ text: 'العنوان: الرياض', visible: true }, { text: 'الهاتف: 0112223344', visible: false }, { text: 'الرقم الضريبي: 310123456700003', visible: true }]
const settings = { ...DEFAULT_RECEIPT_SETTINGS, headerLineItems: items, headerLines: visibleHeaderLines(items) }
const model = buildSimpleDocModel({
  docTitle: 'عرض سعر', invoiceNumber: 'QT-0001', refCode: '', dateIso: '2026-12-06', partyLabel: 'شركة الأمل', paymentLabel: '',
  customerLines: ['الجوال: 0501234567', 'الرقم الضريبي: 3001234567890003'], rows: [], totalMinor: 0, paidMinor: 0, settings,
})

{
  // ① القائمة الكاملة تحمل حالة كل سطر، وheaderLines = الظاهرة فقط
  assert.deepEqual(visibleHeaderLines(items), ['العنوان: الرياض', 'الرقم الضريبي: 310123456700003'])
  assert.deepEqual(headerLineItemsOf({ headerLines: ['قديم أ', 'قديم ب'] }), [{ text: 'قديم أ', visible: true }, { text: 'قديم ب', visible: true }], 'الإعدادات القديمة تُشتق كلها ظاهرة')
  R.ok('headerLineItems يحفظ حالة كل سطر، والإعدادات القديمة تُشتق كلها ظاهرة')
}
{
  // ② كل قوالب الفاتورة (A4 بأربعة أنماط + A5 + الحراري + قوالب المعاينة) تحترم إخفاء السطر
  let templates = 0
  for (const style of A4_STYLES) for (const paper of ['a4', 'a5']) {
    const html = renderInvoiceA4Html(model, cur, { ...settings, a4Style: style.id }, paper)
    assert.ok(html.includes('العنوان: الرياض') && html.includes('310123456700003'), `A4 ${style.id}/${paper} يفقد سطراً ظاهراً`)
    assert.ok(!html.includes('0112223344'), `A4 ${style.id}/${paper} يطبع سطراً مخفياً`)
    templates++
  }
  const thermal = renderReceiptHtml(model, cur, settings)
  assert.ok(thermal.includes('العنوان: الرياض') && !thermal.includes('0112223344'), 'الحراري لا يحترم إخفاء السطر')
  for (const template of ['thermal', 'a4', 'a5', 'tax', 'compact', 'delivery']) {
    const html = buildModelHtml(model, cur, settings, template)
    assert.ok(!html.includes('0112223344') && html.includes('310123456700003'), `قالب ${template} لا يطابق حالة السطور`)
    templates++
  }
  // مفتاح «سطور الترويسة» الشامل ما زال يحجب الكل
  assert.ok(!renderReceiptHtml(model, cur, { ...settings, showHeaderLines: false }).includes('310123456700003'))
  R.ok(`${templates} قالباً يطبع السطور الظاهرة فقط ويحجب المخفي — والمفتاح الشامل ما زال يعمل`)
}
{
  // ③ اسم المنشأة مفتاح مستقل في كل القوالب؛ السطور تبقى
  const hidden = { ...settings, showCompanyName: false }
  for (const style of A4_STYLES) assert.ok(!renderInvoiceA4Html(model, cur, { ...hidden, a4Style: style.id }).includes('تَحَكَّم'), `نمط ${style.id} يطبع الاسم المخفي`)
  assert.ok(!renderReceiptHtml(model, cur, hidden).includes('class="center shop"'), 'الحراري يطبع الاسم المخفي')
  assert.ok(renderReceiptHtml(model, cur, { ...hidden, showCompanyName: undefined }).includes('class="center shop"'), 'القديم (undefined) يجب أن يُظهر الاسم')
  assert.ok(renderInvoiceA4Html(model, cur, { ...hidden, showCompanyName: true }).includes('class="shop"'), 'true يجب أن يُظهر الاسم')
  const src = read('ui/print/printInvoiceA4.ts')
  /* v1.0.70: المسار صار helper واحداً companyHidden(s) = showCompanyName===false || ترويسة مصوَّرة تُخفي الهوية —
     الأنماط الأربعة ما زالت تمرّ به (3 مواضع)، والسلوك أعلاه يفحصه بالعرض الفعلي */
  const viaHelper = (src.match(/companyHidden\(s\) \? '' :/g) ?? []).length
  assert.ok(viaHelper === 3 || (src.match(/s\.showCompanyName === false \? '' :/g) ?? []).length === 3, 'A4: أنماطه الأربعة لا تتحكم في الاسم كلها')
  assert.ok(/function companyHidden\(s: ReceiptSettings\): boolean \{\s*return s\.showCompanyName === false \|\| identityHidden\(s\)/.test(src), 'companyHidden يجب أن يبقى showCompanyName === false أول شروطه')
  assert.ok(/settings\.showCompanyName === false \|\| identityHidden \? '' : `<div class="center shop">/.test(read('ui/print/printReceipt.ts')), 'الحراري لا يتحكم في الاسم')
  R.ok('اسم المنشأة مفتاح مستقل (showCompanyName) في A4 بأربعة أنماط والحراري — والقديم يُظهره')
}
{
  // ④ المخزن: الكتابة تزامن القائمتين، والحل الفعلي يحجب سطور الهوية بنداً بنداً
  const store = read('stores/app.store.ts')
  assert.ok(/if \(patch\.headerLineItems\) patch\.headerLines = visibleHeaderLines\(patch\.headerLineItems\)/.test(store), 'كتابة headerLineItems لا تحدّث headerLines')
  assert.ok(/else if \(patch\.headerLines\) patch\.headerLineItems = patch\.headerLines\.map\(\(text\) => \(\{ text, visible: true \}\)\)/.test(store), 'الكاتب القديم لا يشتق القائمة الكاملة')
  assert.ok(/visibleIdentityHeaderLines\(identitySetup, einvoice, receipt\.identityLineVisibility\)/.test(store), 'سطور الهوية لا تُحجب بنداً بنداً')
  assert.ok(/headerLineItems: customItems \}/.test(store), 'الإعدادات الفعلية لا تحمل السطور الحرة وحدها في headerLineItems')
  assert.ok(/withBranchReportIdentity\(baseReportPrint, companySetup, baseEinvoice, false, baseReceipt\.identityLineVisibility\)/.test(store), 'ترويسة التقارير لا تتبع إخفاء بنود الهوية')
  assert.equal(IDENTITY_HEADER_KEYS.length, 5)
  R.ok('المخزن يزامن headerLines/headerLineItems ويحجب بنود الهوية في الفاتورة والتقرير')
}
{
  // ⑤ بيانات العميل: مفتاح كل بند؛ الفاتورة لا تُظهرها إلا بعد التفعيل الصريح
  const card = { nameAr: 'شركة الأمل', phone: '0501234567', address: 'الرياض', taxNumber: '3001234567890003', email: 'a@x.sa' }
  const all = documentCustomerLines(card, undefined, 1, undefined)
  assert.ok(all.includes('الجوال: 0501234567') && all.includes('الرقم الضريبي: 3001234567890003'))
  const hidden = documentCustomerLines(card, undefined, 1, { phone: false, taxNumber: false })
  assert.ok(!hidden.includes('الجوال: 0501234567') && !hidden.includes('الرقم الضريبي: 3001234567890003') && hidden.includes('العنوان: الرياض'))
  assert.deepEqual(invoiceCustomerLines(card, settings), [], 'الفاتورة تطبع بيانات العميل بلا تفعيل')
  const onlyPhone = Object.fromEntries(CUSTOMER_FIELD_KEYS.map((key) => [key, key === 'phone']))
  assert.deepEqual(invoiceCustomerLines(card, { ...settings, showCustomerDetails: true, customerFieldVisibility: onlyPhone }), ['الجوال: 0501234567'])
  assert.deepEqual(invoiceCustomerLines(null, { ...settings, showCustomerDetails: true }), [])
  for (const page of ['ui/pages/PosPage.tsx', 'ui/pages/SalesInvoicesPage.tsx', 'ui/pages/SaleReturnsPage.tsx', 'ui/pages/ActivityInvoicesHubs.tsx', 'ui/pages/ContractingInvoicesPage.tsx', 'ui/pages/AdvancedSalesInvoicePage.tsx']) {
    assert.ok(/customerLines:\s*invoiceCustomerLines\(/.test(read(page)), `${page} لا يمرر بنود بيانات العميل للنموذج`)
  }
  assert.equal((read('ui/pages/QuotationsPage.tsx').match(/receipt\.customerFieldVisibility\)/g) ?? []).length, 2, 'عرض السعر لا يطبّق مفاتيح بيانات العميل في مسودته ومُرسله')
  R.ok('بيانات العميل: مفتاح كل بند في العرض والفاتورة (بعد التفعيل) — 8 صفحات تمررها للنموذج')
}
{
  // ⑥ الواجهة: محرر سطور بمفتاح كل سطر + مجموعتا بنود المنشأة والعميل + المفاتيح السريعة
  const page = read('ui/pages/PrintSettingsPage.tsx')
  for (const marker of ['data-header-line-editor', 'data-header-line-visible={index}', 'data-header-line-remove={index}', 'data-header-line-add', 'data-identity-visibility', 'data-identity-toggle={key}', 'data-customer-visibility', 'data-customer-toggle={key}']) {
    assert.ok(page.includes(marker), `صفحة إعدادات الطباعة تفتقد ${marker}`)
  }
  assert.ok(/key: 'showCompanyName', label: 'اسم المنشأة'/.test(page) && /key: 'showCustomerDetails'/.test(page), 'مفتاحا الاسم وبيانات العميل ليسا ضمن عناصر الفاتورة')
  assert.ok(/updateReceipt\(\{ headerLineItems: items, headerLines: visibleHeaderLines\(items\) \}\)/.test(page), 'المحرر لا يكتب القائمتين معاً')
  assert.ok(!/updateReceipt\(\{ headerLines: e\.target\.value\.split\('\\n'\) \}\)/.test(page), 'محرر textarea القديم ما زال يكتب headerLines وحدها')
  const quick = read('ui/components/QuickPrintSettings.tsx')
  assert.ok(/\['showCompanyName', 'اسم المنشأة'\]/.test(quick) && /\['showCustomerDetails',/.test(quick), 'الإعدادات السريعة لا تعرض المفتاحين')
  R.ok('صفحة إعدادات الطباعة: محرر سطور بمفتاح كل سطر + بنود المنشأة والعميل + المفاتيح السريعة')
}
R.done()
