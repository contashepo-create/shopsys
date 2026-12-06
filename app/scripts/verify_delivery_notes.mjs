/**
 * بوابة سندات التسليم — طلب المالك 2026-12-06.
 *
 * السند **دليل تسليم توثيقي**: لا قيد ولا مخزون ولا رصيد؛ يُنشأ «مفتوحاً» ويُوقّعه
 * المستلم فيصير «مُسلَّماً» فتستجد بنوده. البوابة تفحص النواة فعلياً (تشغيل لا نص)
 * ثم تحرص نصياً على أن المخزن لا يقيّد شيئاً، وأن القسم موصولاً بالتنقل والصلاحيات
 * والإعدادات، وأن الطباعة تحمل خانات التوقيع ولا تعرض ألفاظ التحصيل.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { reporter } from './auditKit.mjs'
import {
  validateDeliveryNote, deliveryNoteTotals, deliveryNoteLinesFromSale, deliveryNoteLinesFromQuotation,
  deliveryNoteLinesFromBoq, deliveryAddressFromCustomer, assertDeliveryNoteTransition, DELIVERY_NOTE_TRANSITIONS,
  DELIVERY_NOTE_STATUS_AR, normalizeDeliveryNoteReference,
} from '../src/core/deliveryNotes.ts'
import { buildSimpleDocModel, DEFAULT_RECEIPT_SETTINGS } from '../src/core/receipt.ts'
import { buildModelHtml } from '../src/ui/print/printDoc.ts'
import { getCountry } from '../src/core/countries.ts'

const R = reporter('سندات التسليم — مستند توثيقي بلا قيد')
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')
const repo = read('data/repo.ts')
const core = read('core/deliveryNotes.ts')
const page = read('ui/pages/DeliveryNotesPage.tsx')
const app = read('App.tsx')
const nav = read('ui/navCatalog.tsx')
const perms = read('core/permissions.ts')
const coa = read('core/coaVisibility.ts')
const guides = read('core/guideSections.ts')
const frame = read('ui/components/InvoicePOSFrame.tsx')
const lines = read('ui/components/InvoiceLinesTable.tsx')
const drafts = read('ui/components/InvoiceDraftsModal.tsx')
const share = read('ui/print/shareDoc.ts')
const receiptPrint = read('ui/print/printReceipt.ts')
const a4Print = read('ui/print/printInvoiceA4.ts')
const receipt = read('core/receipt.ts')
const css = read('index.css')
const solid = readFileSync(new URL('./verify_solid_documents.mjs', import.meta.url), 'utf8')

const PNG = 'data:image/png;base64,' + 'AAAA'.repeat(30)
const line = (over = {}) => ({ itemId: 7, code: 'TEA-1', nameAr: 'شاي معتّق', qty: 3, unitAr: 'علبة', unitPriceMinor: 6000, notes: '', ...over })

/* ─── النواة فعلياً ─── */
{
  assert.deepEqual(validateDeliveryNote({ customerName: '', date: '2026-12-06', lines: [line()] }), ['اسم العميل (المستلم) مطلوب'])
  assert.ok(validateDeliveryNote({ customerName: 'عميل', date: 'bad', lines: [line()] }).length === 1)
  assert.ok(validateDeliveryNote({ customerName: 'عميل', date: '2026-12-06', lines: [] }).length > 0)
  assert.ok(validateDeliveryNote({ customerName: 'عميل', date: '2026-12-06', lines: [line({ qty: 0 })] }).length > 0)
  assert.ok(validateDeliveryNote({ customerName: 'عميل', date: '2026-12-06', lines: [line({ qty: -2 })] }).length > 0)
  assert.ok(validateDeliveryNote({ customerName: 'عميل', date: '2026-12-06', lines: [line({ unitPriceMinor: -1 })] }).length > 0)
  assert.deepEqual(validateDeliveryNote({ customerName: 'عميل', date: '2026-12-06', lines: [line()] }), [])
  /* «المرجع» — خانة أمر الشراء نفسها (رقم أمر شراء العميل/LPO): تهذيب وحد أقصى */
  assert.equal(normalizeDeliveryNoteReference('  LPO-4417 '), 'LPO-4417'); assert.equal(normalizeDeliveryNoteReference(undefined), '')
  assert.ok(validateDeliveryNote({ customerName: 'عميل', date: '2026-12-06', lines: [line()], reference: 'x'.repeat(81) }).length === 1)
  assert.deepEqual(validateDeliveryNote({ customerName: 'عميل', date: '2026-12-06', lines: [{ itemId: null, code: '', nameAr: 'نقل', qty: 1, unitAr: 'مقطوعية', unitPriceMinor: 0, notes: '' }] }), [])
  R.ok('التحقق: المستلم والتاريخ وبند بكمية موجبة — والبند الحرّ صالح باسمه')
}
{
  const t = deliveryNoteTotals([line(), line({ qty: 1.5, unitPriceMinor: 1000 })])
  assert.equal(t.itemCount, 2); assert.equal(t.qty, 4.5); assert.equal(t.totalMinor, 19500)
  const fromSale = deliveryNoteLinesFromSale({ lines: [{ itemId: 7, nameAr: 'شاي', qty: 2, unitPriceMinor: 6000, serials: ['S1'] }] }, [{ id: 7, sku: 'TEA-1', baseUnit: 'علبة' }])
  assert.deepEqual(fromSale, [{ itemId: 7, code: 'TEA-1', nameAr: 'شاي', qty: 2, unitAr: 'علبة', unitPriceMinor: 6000, notes: 'سيريال: S1' }])
  assert.deepEqual(deliveryNoteLinesFromQuotation({ lines: [{ nameAr: 'حفر', qty: 10, unitAr: 'م2', unitPriceMinor: 5 }] }), [{ itemId: null, code: '', nameAr: 'حفر', qty: 10, unitAr: 'م2', unitPriceMinor: 5, notes: '' }])
  assert.deepEqual(deliveryNoteLinesFromBoq([{ code: '1-1', descriptionAr: 'خرسانة', unit: 'م3', qty: 4, unitPriceMinor: 9 }]), [{ itemId: null, code: '1-1', nameAr: 'خرسانة', qty: 4, unitAr: 'م3', unitPriceMinor: 9, notes: '' }])
  assert.equal(deliveryAddressFromCustomer({ buildingNo: '12', address: 'شارع الملك', city: 'الرياض', postalCode: '123' }), '12، شارع الملك، الرياض 123')
  assert.equal(deliveryAddressFromCustomer(null), '')
  R.ok('الإجماليات و«تعبئة من» فاتورة/عرض/جدول كميات وعنوان التسليم من البطاقة')
}
{
  assert.deepEqual(DELIVERY_NOTE_TRANSITIONS, { open: ['delivered', 'cancelled'], delivered: ['cancelled'], cancelled: ['open'] })
  assert.deepEqual(Object.keys(DELIVERY_NOTE_STATUS_AR).sort(), ['cancelled', 'delivered', 'open'])
  assert.doesNotThrow(() => assertDeliveryNoteTransition('open', 'delivered'))
  assert.doesNotThrow(() => assertDeliveryNoteTransition('delivered', 'cancelled'))
  assert.doesNotThrow(() => assertDeliveryNoteTransition('cancelled', 'open'))
  assert.throws(() => assertDeliveryNoteTransition('cancelled', 'delivered'))
  assert.throws(() => assertDeliveryNoteTransition('delivered', 'open'))
  assert.doesNotThrow(() => assertDeliveryNoteTransition('open', 'open'), 'إعادة تعيين نفس الحالة لا شيء (no-op)')
  R.ok('انتقالات الحالة: لا تسليم بلا توقيع، ولا عودة من «مُسلَّم» إلى «مفتوح»')
}

/* ─── المخزن: خمسة أفعال بلا أي قيد ─── */
{
  for (const rx of [/export interface DeliveryNote\b/, /noteNumber: string \/\/ DN-0001/, /export type DeliveryNoteInput/, /export type DeliveryNoteChanges/, /export interface DeliveryNoteSignature/])
    assert.ok(rx.test(core), `نموذج سند التسليم ناقص: ${rx}`)
  assert.ok(/مستند توثيقي|لا يقيّد شيئاً/.test(core), 'لم يوثَّق أن السند بلا قيد')
  for (const rx of [/deliveryNotes: DeliveryNote\[\]/, /addDeliveryNote: \(input: DeliveryNoteInput\) => DeliveryNote/, /updateDeliveryNote: \(id: number, changes: DeliveryNoteChanges\) => DeliveryNote/, /setDeliveryNoteStatus: \(id: number, status: DeliveryNoteStatus\) => void/, /signDeliveryNote: \(id: number, signature: DeliveryNoteSignature\) => DeliveryNote/, /deleteDeliveryNote: \(id: number\) => void/])
    assert.ok(rx.test(repo), `المتجر بلا فعل سند التسليم: ${rx}`)
  const block = repo.slice(repo.indexOf('addDeliveryNote: (input) =>'), repo.indexOf('pendingPartOrders: [],', repo.indexOf('addDeliveryNote: (input) =>')))
  assert.ok(block.length > 1000, 'كتلة أفعال سند التسليم غير مكتملة')
  assert.ok(!/postEntry|buildEntry|journalEntry|stockQty\s*[:=]|adjustStock|moveStock|postMovement/i.test(block), 'سند التسليم يجب ألا يُنشئ قيداً أو حركة مخزون')
  assert.ok(/status: 'open'/.test(block) && /status: 'delivered'/.test(block), 'الحالة الأولية «مفتوح» والتوقيع ينقلها إلى «مُسلَّم»')
  assert.ok(/تسليم السند يتطلب توقيع المستلم/.test(block), 'يجب ألا يُسلَّم السند يدوياً')
  assert.ok(/assertDeliveryNoteTransition\(current\.status, status\)/.test(block), 'انتقالات الحالة لا تُفحص في المخزن')
  assert.ok(/لا يُحذف/.test(block), 'السند المُسلَّم يجب ألا يُحذف')
  assert.ok(/مُسلَّم بتوقيع المستلم — لا تُعدَّل بنوده/.test(block), 'السند المُسلَّم يجب ألا تُعدَّل بنوده')
  assert.ok(/appendCustomerContact\(/.test(block), 'لقطة جهة التواصل وقت الربط غير ملتقَطة')
  assert.ok(/'delivery_note'/ .test(repo.slice(repo.indexOf('export interface AdvancedInvoiceDraft'), repo.indexOf('export interface AdvancedInvoiceDraft') + 600)), 'نوع المسودة «delivery_note» غير معرَّف')
  R.ok('المتجر: إنشاء/تعديل/حالة/توقيع/حذف — بلا قيد ولا مخزون، والملغي والمُسلَّم محميان')
}

/* ─── القسم موصول: مسار · تنقل · صلاحيات · إعدادات · دليل ─── */
{
  assert.ok(/import\('\.\/ui\/pages\/DeliveryNotesPage\.tsx'\)/.test(app), 'الصفحة غير محمَّلة في App')
  assert.ok(/<Route path="\/sales\/delivery-notes"/.test(app), 'المسار /sales/delivery-notes غير مسجَّل')
  assert.ok(/path: '\/sales\/delivery-notes'/.test(nav), 'القسم غير مضاف لشريط القوائم')
  assert.ok(/'sales\.delivery-note\.manage'/.test(perms), 'الصلاحية sales.delivery-note.manage غير معرَّفة')
  assert.ok(/prefix: '\/sales\/delivery-notes', perm: 'sales\.delivery-note\.manage'/.test(perms), 'المسار غير مرتبط بالصلاحية')
  assert.ok(/'\/sales\/delivery-notes'/.test(coa), 'المسار غير معرَّف في coaVisibility')
  assert.ok(/'\/sales\/delivery-notes'/.test(guides), 'دليل القسم غير مكتوب')
  R.ok('قسم «سندات التسليم»: مسار + تنقل + صلاحية مستقلة + دليل')
}

/* ─── الصفحة: نفس هيئة أمر الشراء وأدواته ─── */
{
  for (const marker of ['data-dn-list', 'data-dn-row', 'data-dn-doc-editor', 'data-dn-lines', 'data-dn-totals', 'data-dn-notes', 'data-dn-signature', 'data-dn-sign=', 'data-dn-free-line', 'data-dn-reference'])
    assert.ok(page.includes(marker), `الصفحة بلا معرّف فحص: ${marker}`)
  assert.ok(/<InvoicePOSFrame[\s\S]{0,400}docKind="delivery_note"/.test(page), 'المحرر لا يستعمل إطار الفاتورة بهوية سند التسليم')
  assert.ok(/ledgerLabel="سجل سندات التسليم"/.test(page), 'شريط الحالة لا يسمّي سجل السندات')
  assert.ok(/label: 'المرجع', value: note\.reference/.test(page) && /reference: normalizeDeliveryNoteReference\(input\.reference\)/.test(repo), 'المرجع لا يُحفظ ولا يُطبع في بيانات السند')
  assert.ok(/<SignaturePad/.test(page), 'لوحة توقيع المستلم غائبة')
  assert.ok(/<FillFromPicker sources=\{fillSources\}/.test(page), 'زر «تعبئة من» غائب')
  assert.ok(/group: 'فواتير البيع'/.test(page) && /group: 'عروض الأسعار'/.test(page) && /group: 'المشاريع'/.test(page), 'مصادر التعبئة ناقصة')
  assert.ok(/kind: 'delivery_note'/.test(page), 'المسودات لا تُحفظ بنوعها المستقل')
  assert.ok(/editableFreeNames/.test(page), 'تحرير البند الحرّ غير مفعّل')
  assert.ok(/useUnsavedChangesGuard\(signature\)/.test(page), 'حارس التغييرات غير المحفوظة غائب')
  assert.ok(/documentary: true/.test(page), 'نموذج الطباعة لا يُعلن أنه مستند توثيقي')
  assert.ok(/signatureBlocks: \[/.test(page), 'خانات التوقيع غير ممرَّرة للطباعة')
  assert.ok(/withPrices \? template : 'delivery'/.test(page), 'إخفاء الأسعار لا يفرض قالب «إذن تسليم»')
  assert.ok(/docLabel: 'سند تسليم'/.test(page), 'تسمية المستند في مشاركة PDF غير صحيحة')
  assert.ok(/docKind\?: /.test(frame) && /delivery_note/.test(frame), 'الإطار لا يعرف docKind=delivery_note')
  assert.ok(/ledgerLabel\?: string/.test(frame), 'الإطار لا يقبل تسمية الدفتر')
  assert.ok(/editableFreeNames\?: boolean/.test(lines) && /priceLabel\?: string/.test(lines), 'جدول البنود بلا تحرير البند الحرّ')
  assert.ok(/'delivery_note'/.test(drafts), 'مودال المسودات لا يعرف سندات التسليم')
  assert.ok(/\.invoice-pos-delivery_note\b/.test(css), 'هوية سند التسليم اللونية غير معرَّفة')
  R.ok('الصفحة: محرر بهوية مستقلة، توقيع، تعبئة من، مسودات، بند حرّ، حارس تغييرات')
}

/* ─── الطباعة والمشاركة ─── */
{
  const cur = getCountry('SA').currency
  const settings = { ...DEFAULT_RECEIPT_SETTINGS, showSignatures: true, showWords: true }
  const model = buildSimpleDocModel({
    docTitle: 'سند تسليم', invoiceNumber: 'DN-0001', refCode: 'DN-0001', dateIso: '2026-12-06', partyLabel: 'عميل',
    paymentLabel: 'توثيقي', rows: [{ nameAr: 'TEA-1 — شاي', qty: 3, unit: 'علبة', unitPriceMinor: 6000, totalMinor: 18000 }],
    totalMinor: 18000, paidMinor: 0, settings, documentary: true,
    meta: [{ label: 'المصدر', value: 'فاتورة S-1' }],
    signatureBlocks: [{ role: 'المُسلِّم', caption: 'المنشأة' }, { role: 'المستلم', caption: 'سالم', dataUrl: PNG }],
  })
  assert.equal(model.rows[0].qtyLabel, '3 علبة')
  assert.equal(model.documentary, true)
  for (const template of ['a4', 'a5', 'tax', 'compact', 'thermal']) {
    const html = buildModelHtml(model, cur, settings, template)
    assert.ok(html.includes('data-signature-blocks') || html.includes('<div class="sigblocks">'), `قالب ${template} بلا خانات توقيع`)
    assert.ok(html.includes(PNG), `قالب ${template} لا يطبع التوقيع المرسوم`)
    /* compact يعرض الرقم بلا تسمية (سند تسليم DN-0001 | …) — المهم ألا يسمّيه «فاتورة» */
    assert.ok(!html.includes('رقم الفاتورة') && (template === 'compact' || html.includes('رقم المستند')) && html.includes('DN-0001'), `قالب ${template}: تسمية الرقم كمستند توثيقي`)
    assert.ok(!html.includes('المتبقي (آجل)') && !html.includes('المبلغ كتابةً') && !html.includes('الإجمالي المستحق'), `قالب ${template} يعرض ألفاظ تحصيل`)
  }
  const delivery = buildModelHtml(model, cur, settings, 'delivery')
  assert.ok(!delivery.includes('سعر الوحدة') && !delivery.includes('قيمة البضاعة المُسلَّمة'), 'قالب إذن التسليم يعرض أسعاراً')
  assert.ok(delivery.includes('3 علبة'), 'قالب إذن التسليم بلا وحدة الكمية')
  const priced = buildModelHtml(model, cur, settings, 'a4')
  assert.ok(priced.includes('قيمة البضاعة المُسلَّمة'), 'A4 بلا تسمية قيمة البضاعة للمستند التوثيقي')
  /* المستندات الأخرى لا تتأثر */
  const invoice = buildModelHtml({ ...model, documentary: false, signatureBlocks: undefined }, cur, settings, 'a4')
  assert.ok(invoice.includes('رقم الفاتورة') && invoice.includes('الإجمالي المستحق') && invoice.includes('المتبقي (آجل)'), 'الفاتورة العادية تغيّرت بغير قصد')
  assert.ok(/documentary\?: boolean/.test(receipt), 'ReceiptModel بلا حقل documentary')
  assert.ok(/documentary\?: boolean/.test(receipt.slice(receipt.indexOf('export function buildSimpleDocModel'))), 'buildSimpleDocModel لا يقبل documentary')
  assert.ok(/model\.documentary \? 'رقم المستند' : 'رقم الفاتورة'/.test(receiptPrint), 'الرول الحراري لا يميّز المستند التوثيقي')
  assert.ok(/!model\.documentary && \(model\.remainingMinor/.test(receiptPrint), 'الرول الحراري يعرض «متبقٍ (آجل)» للمستند التوثيقي')
  assert.ok(/m\.documentary \? 'رقم المستند' : 'رقم الفاتورة'/.test(a4Print), 'A4 لا يميّز المستند التوثيقي')
  assert.ok(/!m\.documentary && m\.remainingMinor/.test(a4Print) && /s\.hidePrices \|\| m\.documentary/.test(a4Print), 'A4 يعرض «متبقٍ (آجل)» أو «مبلغ كتابةً» للمستند التوثيقي')
  assert.ok(/'DN'/.test(share) && /سند تسليم/.test(share), 'مشاركة PDF لا تسمّي ملف سند التسليم DN')
  R.ok('الطباعة: كل القوالب تحمل خانتي التوقيع والتوقيع المرسوم وبلا ألفاظ تحصيل؛ وإذن التسليم كميات فقط')
}
{
  assert.ok(/'sale' \| 'purchase' \| 'purchase_order' \| 'quotation' \| 'project' \| 'delivery_note'/.test(solid), 'بوابة المستندات الصلبة لا تعرف نوع المسودة delivery_note')
  assert.ok(/receipt\.signatureBlocks|signatureBlocks\?: \{ role: string/.test(receipt), 'نموذج الطباعة بلا خانات توقيع')
  assert.ok(/rows\[\]\.unit|qtyLabel/.test(receipt), 'وحدة الكمية لا تُلحق بالكمية في نموذج الطباعة')
  R.ok('بوابات المستندات الصلبة ونموذج الطباعة متوافقان مع سندات التسليم')
}
R.done()
