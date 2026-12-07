/**
 * سندات التسليم — النواة والمخزن والطباعة (طلب المالك 2026-12-06).
 *
 * الوعد الجوهري: السند **دليل تسليم توثيقي** — لا قيد ولا حركة مخزون ولا أثر
 * على رصيد العميل. يُنشأ «مفتوحاً»، ويُوقّعه المستلم فيصير «مُسلَّماً» (فيستجد
 * بنوده وعميله وتاريخه)، ويجوز إلغاؤه ثم إعادة فتحه، ولا يُحذف بعد التوقيع.
 *
 * يفحص أيضاً: «تعبئة من» فاتورة/عرض/جدول كميات، عنوان التسليم من بطاقة العميل،
 * خانات التوقيع في الطباعة (القالب «إذن تسليم» يخفي الأسعار ويطبع التوقيع
 * المرسوم)، وبادئة ملف PDF «DN» بدل «INV».
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'

vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))

const { useDataStore } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const {
  validateDeliveryNote, deliveryNoteTotals, deliveryNoteLinesFromSale, deliveryNoteLinesFromQuotation,
  deliveryNoteLinesFromBoq, deliveryAddressFromCustomer, assertDeliveryNoteTransition, DELIVERY_NOTE_TRANSITIONS,
  normalizeDeliveryNoteReference, DELIVERY_NOTE_REFERENCE_MAX,
} = await import('../src/core/deliveryNotes.ts')
const { buildSimpleDocModel, DEFAULT_RECEIPT_SETTINGS } = await import('../src/core/receipt.ts')
const { buildModelHtml } = await import('../src/ui/print/printDoc.ts')
const { shareDocPdfViaWhatsapp } = await import('../src/ui/print/shareDoc.ts')
const { getCountry } = await import('../src/core/countries.ts')

const S = () => useDataStore.getState()
const PNG = 'data:image/png;base64,' + 'AAAA'.repeat(30)
const CUSTOMER = { taxNumber: '', commercialReg: '', email: '', address: 'شارع الملك فهد', city: 'الرياض', postalCode: '12345', buildingNo: '12', nationalId: '' }

let customerId = 0
let teaId = 0
let oilId = 0

beforeAll(() => {
  localStorage.clear()
  const app = useAppStore.getState()
  useAppStore.setState({
    ...app,
    setup: {
      ...app.setup, completed: true, countryCode: 'SA', activityId: 'grocery', shopName: 'اختبار التسليم',
      ownerName: 'المالك', features: [], modules: ['pos', 'inventory'], accountingMode: 'full',
      vatPercent: 15, taxRegistrationStatus: 'not_registered' as never, requireOpenShiftForSales: false,
    },
  })
  S().addCategory('بضائع', [])
  const categoryId = S().categories[0]?.id ?? 0
  S().addItem({
    nameAr: 'شاي معتّق', sku: 'TEA-1', barcodes: ['622200'], categoryId, baseUnit: 'علبة', extraUnits: [],
    costMinor: 4500, stockQty: 24, priceMinor: 6000, minQty: 2, trackExpiry: false, trackSerial: false,
    warrantyMonths: 0, soldByWeight: false, variantColors: [], variantSizes: [], isActive: true,
  })
  S().addItem({
    nameAr: 'زيت طعام', sku: 'OIL-1', barcodes: [], categoryId, baseUnit: 'زجاجة', extraUnits: [],
    costMinor: 5000, stockQty: 4, priceMinor: 7000, minQty: 1, trackExpiry: false, trackSerial: false,
    warrantyMonths: 0, soldByWeight: false, variantColors: [], variantSizes: [], isActive: true,
  })
  teaId = S().items.find((i) => i.sku === 'TEA-1')!.id
  oilId = S().items.find((i) => i.sku === 'OIL-1')!.id
  S().addCustomer({ ...CUSTOMER, nameAr: 'مؤسسة النور', phone: '0500000000', creditLimitMinor: 0, notes: '' } as never)
  customerId = S().customers.at(-1)!.id
})

beforeEach(() => {
  useDataStore.setState({ deliveryNotes: [] })
})
afterEach(() => { vi.restoreAllMocks() })

const stockOf = (id: number) => S().items.find((i) => i.id === id)?.stockQty ?? 0

const baseInput = () => ({
  date: '2026-12-06', customerId, customerName: 'مؤسسة النور', warehouseId: null,
  lines: [{ itemId: teaId, code: 'TEA-1', nameAr: 'شاي معتّق', qty: 3, unitAr: 'علبة', unitPriceMinor: 6000, notes: '' }],
  source: null, deliveryAddress: '', vehiclePlate: '', driverName: '', notes: '', showPrices: false,
  receiverName: '', receiverIdType: '', receiverIdNumber: '',
})

describe('نواة سند التسليم — التحقق والإجماليات والعنوان', () => {
  it('اسم المستلم وتاريخ وبند بكمية موجبة إلزامية', () => {
    expect(validateDeliveryNote({ customerName: '', date: '2026-12-06', lines: baseInput().lines })).toContain('اسم العميل (المستلم) مطلوب')
    expect(validateDeliveryNote({ customerName: 'عميل', date: '', lines: baseInput().lines })).toContain('تاريخ السند مطلوب')
    expect(validateDeliveryNote({ customerName: 'عميل', date: '2026-12-06', lines: [] }).length).toBeGreaterThan(0)
    expect(validateDeliveryNote({ customerName: 'عميل', date: '2026-12-06', lines: [{ ...baseInput().lines[0], qty: -1 }] }).length).toBeGreaterThan(0)
    /* البند الحرّ (بلا صنف) صالح إذا كُتب اسمه */
    expect(validateDeliveryNote({ customerName: 'عميل', date: '2026-12-06', lines: [{ itemId: null, code: '', nameAr: 'نقل وتركيب', qty: 1, unitAr: 'مقطوعية', unitPriceMinor: 0, notes: '' }] })).toEqual([])
    expect(validateDeliveryNote({ customerName: 'عميل', date: '2026-12-06', lines: baseInput().lines })).toEqual([])
  })

  it('الإجماليات: عدد البنود ومجموع الكميات والقيمة (للطباعة فقط)', () => {
    const totals = deliveryNoteTotals([
      { itemId: teaId, code: 'TEA-1', nameAr: 'شاي', qty: 3, unitAr: 'علبة', unitPriceMinor: 6000, notes: '' },
      { itemId: null, code: '', nameAr: 'تركيب', qty: 1.5, unitAr: 'ساعة', unitPriceMinor: 1000, notes: '' },
    ])
    expect(totals.itemCount).toBe(2)
    expect(totals.qty).toBe(4.5)
    expect(totals.totalMinor).toBe(3 * 6000 + 1.5 * 1000)
  })

  it('عنوان التسليم يُستمد من بطاقة العميل: رقم المبنى، الشارع، المدينة، البريد', () => {
    const customer = S().customers.find((c) => c.id === customerId)!
    expect(deliveryAddressFromCustomer(customer)).toBe('12، شارع الملك فهد، الرياض 12345')
    expect(deliveryAddressFromCustomer(null)).toBe('')
  })

  it('انتقالات الحالة: مفتوح ⇒ مُسلَّم/ملغي، مُسلَّم ⇒ ملغي، ملغي ⇒ مفتوح؛ ولا تسليم إلا بالتوقيع', () => {
    expect(DELIVERY_NOTE_TRANSITIONS.open).toEqual(['delivered', 'cancelled'])
    expect(DELIVERY_NOTE_TRANSITIONS.delivered).toEqual(['cancelled'])
    expect(DELIVERY_NOTE_TRANSITIONS.cancelled).toEqual(['open'])
    expect(() => assertDeliveryNoteTransition('open', 'cancelled')).not.toThrow()
    expect(() => assertDeliveryNoteTransition('cancelled', 'delivered')).toThrow()
    expect(() => assertDeliveryNoteTransition('delivered', 'open')).toThrow()
  })
})

describe('«تعبئة من» — نسخ أسماء وكميات فقط', () => {
  it('من فاتورة بيع: الاسم والكمية والوحدة والكود من الكتالوج، والسيريالات في الملاحظات', () => {
    const lines = deliveryNoteLinesFromSale(
      { lines: [
        { itemId: teaId, nameAr: 'شاي معتّق', qty: 2, unitPriceMinor: 6000 },
        { itemId: oilId, nameAr: 'زيت طعام', qty: 1, unitPriceMinor: 7000, notes: 'عبوة كبيرة', serials: ['SN-1', 'SN-2'] },
      ] },
      S().items,
    )
    expect(lines[0]).toMatchObject({ itemId: teaId, code: 'TEA-1', nameAr: 'شاي معتّق', qty: 2, unitAr: 'علبة', unitPriceMinor: 6000, notes: '' })
    expect(lines[1]).toMatchObject({ itemId: oilId, code: 'OIL-1', unitAr: 'زجاجة' })
    expect(lines[1].notes).toContain('عبوة كبيرة')
    expect(lines[1].notes).toContain('SN-1 · SN-2')
  })

  it('من عرض سعر: البند الحرّ يحمل اسمه ووحدته وitemId=null', () => {
    const lines = deliveryNoteLinesFromQuotation({ lines: [{ nameAr: 'أعمال حفر', qty: 10, unitAr: 'م2', unitPriceMinor: 15000 }] })
    expect(lines).toEqual([{ itemId: null, code: '', nameAr: 'أعمال حفر', qty: 10, unitAr: 'م2', unitPriceMinor: 15000, notes: '' }])
  })

  it('من جدول كميات مشروع: كود البند ووصفه ووحدته', () => {
    const lines = deliveryNoteLinesFromBoq([{ code: '1-2', descriptionAr: 'خرسانة مسلحة', unit: 'م3', qty: 20, unitPriceMinor: 45000 }])
    expect(lines).toEqual([{ itemId: null, code: '1-2', nameAr: 'خرسانة مسلحة', qty: 20, unitAr: 'م3', unitPriceMinor: 45000, notes: '' }])
  })
})

describe('المرجع — نفس «المرجع» في أمر الشراء (مرجع داخلي أو رقم أمر شراء العميل)', () => {
  it('يُهذَّب ويُقصّ عند الحد، والتحقق يرفض الأطول، والمخزن يحفظه ويعدّله حتى بعد التسليم (ليس من الحقول المجمَّدة)', () => {
    expect(normalizeDeliveryNoteReference('  LPO-4417 ')).toBe('LPO-4417')
    expect(normalizeDeliveryNoteReference(undefined)).toBe('')
    expect(normalizeDeliveryNoteReference(42)).toBe('')
    expect(normalizeDeliveryNoteReference('x'.repeat(100))).toHaveLength(DELIVERY_NOTE_REFERENCE_MAX)
    expect(validateDeliveryNote({ customerName: 'عميل', date: '2026-12-06', lines: baseInput().lines, reference: 'x'.repeat(81) }), 'مرجع أطول من الحد مرفوض').toContain(`المرجع طويل جداً (${DELIVERY_NOTE_REFERENCE_MAX} حرفاً كحد أقصى)`)
    expect(validateDeliveryNote({ customerName: 'عميل', date: '2026-12-06', lines: baseInput().lines, reference: 'LPO-1' })).toEqual([])
    const note = S().addDeliveryNote({ ...baseInput(), reference: '  LPO-4417  ' })
    expect(note.reference, 'يُحفظ مهذَّباً').toBe('LPO-4417')
    expect(S().addDeliveryNote(baseInput()).reference, 'سند بلا مرجع ⇒ فارغ').toBe('')
    S().signDeliveryNote(note.id, { receiverName: 'سالم', dataUrl: PNG })
    expect(S().updateDeliveryNote(note.id, { reference: 'LPO-9000' }).reference, 'المرجع يُعدَّل بعد التسليم').toBe('LPO-9000')
    expect(() => S().updateDeliveryNote(note.id, { reference: 'x'.repeat(95) })).not.toThrow('المخزن يقصّ المرجع عند الحد بدل الرفض')
    expect(S().deliveryNotes.find((row) => row.id === note.id)!.reference).toHaveLength(DELIVERY_NOTE_REFERENCE_MAX)
  })
})

describe('المخزن — دورة حياة سند التسليم بلا قيد ولا مخزون ولا رصيد', () => {
  it('الإنشاء: DN-0001 مفتوح، لقطة جهة تواصل للعميل، والمخزون والرصيد كما هما', () => {
    const stockBefore = stockOf(teaId)
    const balanceBefore = S().getCustomerBalance(customerId)
    const note = S().addDeliveryNote(baseInput())
    expect(note.noteNumber).toBe('DN-0001')
    expect(note.status).toBe('open')
    expect(note.customerId).toBe(customerId)
    expect(note.customerContactHistory?.length, 'لقطة جهة التواصل مفقودة').toBe(1)
    expect(note.createdBy).toBe('المالك')
    expect(S().deliveryNotes).toHaveLength(1)
    expect(stockOf(teaId), 'سند التسليم حرّك المخزون!').toBe(stockBefore)
    expect(S().getCustomerBalance(customerId), 'سند التسليم حرّك رصيد العميل!').toBe(balanceBefore)
    /* عميل حرّ بلا بطاقة: الاسم المكتوب يُحفظ بلا لقطة */
    const free = S().addDeliveryNote({ ...baseInput(), customerId: null, customerName: 'مستلم نقدي' })
    expect(free.noteNumber).toBe('DN-0002')
    expect(free.customerContactHistory).toBeUndefined()
  })

  it('الإنشاء يرفض عميلاً غير موجود ومخزناً غير موجود وبنوداً فارغة', () => {
    expect(() => S().addDeliveryNote({ ...baseInput(), customerId: 999999 })).toThrow('العميل غير موجود')
    expect(() => S().addDeliveryNote({ ...baseInput(), warehouseId: 999999 })).toThrow('مخزن التسليم غير موجود')
    expect(() => S().addDeliveryNote({ ...baseInput(), lines: [] })).toThrow()
    expect(() => S().addDeliveryNote({ ...baseInput(), customerName: '', customerId: null })).toThrow('اسم العميل')
  })

  it('التعديل يغيّر الملاحظات والعنوان والبنود، ويحدّث updatedAt', () => {
    const note = S().addDeliveryNote(baseInput())
    const updated = S().updateDeliveryNote(note.id, { notes: 'تم التسليم باب الجرانيت', deliveryAddress: 'حي النرجس', lines: [...note.lines, { itemId: oilId, code: 'OIL-1', nameAr: 'زيت طعام', qty: 2, unitAr: 'زجاجة', unitPriceMinor: 7000, notes: '' }] })
    expect(updated.notes).toBe('تم التسليم باب الجرانيت')
    expect(updated.deliveryAddress).toBe('حي النرجس')
    expect(updated.lines).toHaveLength(2)
    expect(updated.updatedAt).toBeTruthy()
    expect(S().deliveryNotes[0].lines).toHaveLength(2)
    /* تغيير العميل يلتقط لقطة جهة تواصل جديدة */
    S().addCustomer({ ...CUSTOMER, nameAr: 'شركة الأمل', phone: '0500000001', creditLimitMinor: 0, notes: '' } as never)
    const other = S().customers.at(-1)!.id
    const switched = S().updateDeliveryNote(note.id, { customerId: other, customerName: 'شركة الأمل' })
    expect(switched.customerId).toBe(other)
    expect(switched.customerContactHistory?.length).toBeGreaterThanOrEqual(1)
  })

  it('الإلغاء وإعادة الفتح؛ ولا تسليم يدوياً — التسليم يتطلب التوقيع', () => {
    const note = S().addDeliveryNote(baseInput())
    expect(() => S().setDeliveryNoteStatus(note.id, 'delivered')).toThrow('توقيع المستلم')
    S().setDeliveryNoteStatus(note.id, 'cancelled')
    expect(S().deliveryNotes[0].status).toBe('cancelled')
    expect(() => S().updateDeliveryNote(note.id, { notes: 'محاولة' })).toThrow('ملغي')
    S().setDeliveryNoteStatus(note.id, 'open')
    expect(S().deliveryNotes[0].status).toBe('open')
  })

  it('التوقيع: اسم المستلم مطلوب وصورة PNG صالحة؛ فيصير «مُسلَّماً» وتستجد بنوده', () => {
    const note = S().addDeliveryNote(baseInput())
    expect(() => S().signDeliveryNote(note.id, { receiverName: '', dataUrl: PNG })).toThrow('اسم المستلم مطلوب')
    expect(() => S().signDeliveryNote(note.id, { receiverName: 'سالم', dataUrl: 'data:image/png;base64,short' })).toThrow()
    expect(() => S().signDeliveryNote(note.id, { receiverName: 'سالم', dataUrl: 'https://example.com/sig.png' })).toThrow()
    const signed = S().signDeliveryNote(note.id, { receiverName: 'سالم العتيبي', receiverIdType: 'هوية وطنية', receiverIdNumber: '1098765432', dataUrl: PNG })
    expect(signed.status).toBe('delivered')
    expect(signed.receiverName).toBe('سالم العتيبي')
    expect(signed.receiverIdType).toBe('هوية وطنية')
    expect(signed.receiverIdNumber).toBe('1098765432')
    expect(signed.receiverSignatureDataUrl).toBe(PNG)
    expect(signed.signedAt).toBeTruthy()
    expect(() => S().updateDeliveryNote(note.id, { notes: 'ملاحظة فقط' })).not.toThrow()
    expect(() => S().updateDeliveryNote(note.id, { lines: [] as never })).toThrow()
    expect(() => S().updateDeliveryNote(note.id, { customerId: null })).toThrow('مُسلَّم')
    expect(() => S().deleteDeliveryNote(note.id)).toThrow('لا يُحذف')
    expect(() => S().signDeliveryNote(note.id, { receiverName: 'آخر', dataUrl: PNG })).not.toThrow()
    /* السند المُسلَّم يجوز إلغاؤه (تسليم خاطئ) لكنه لا يعود «مفتوحاً» */
    S().setDeliveryNoteStatus(note.id, 'cancelled')
    expect(() => S().setDeliveryNoteStatus(S().deliveryNotes[0].id, 'open')).not.toThrow()
  })

  it('الحذف: المفتوح والملغي فقط', () => {
    const note = S().addDeliveryNote(baseInput())
    S().deleteDeliveryNote(note.id)
    expect(S().deliveryNotes).toHaveLength(0)
    expect(() => S().deleteDeliveryNote(note.id)).toThrow('غير موجود')
  })
})

describe('الطباعة — خانات التوقيع وقالب «إذن تسليم» وبادئة الملف', () => {
  const cur = getCountry('SA')!.currency
  const settings = () => useAppStore.getState().receipt
  const modelArgs = () => ({
    docTitle: 'سند تسليم', invoiceNumber: 'DN-0001', refCode: 'DN-0001', dateIso: '2026-12-06',
    partyLabel: 'مؤسسة النور', paymentLabel: 'مستند توثيقي — لا أثر محاسبي',
    rows: [{ nameAr: 'TEA-1 — شاي معتّق', qty: 3, unit: 'علبة', unitPriceMinor: 6000, totalMinor: 18000 }],
    totalMinor: 18000, paidMinor: 0, operatorName: 'المالك', settings: settings(),
    meta: [{ label: 'المصدر', value: 'فاتورة SAL-1' }],
    signatureBlocks: [{ role: 'توقيع المُسلِّم', caption: 'اختبار التسليم' }, { role: 'توقيع المستلم', caption: 'سالم', dataUrl: PNG }],
    documentary: true,
  })
  const model = () => buildSimpleDocModel(modelArgs())

  it('النموذج يحمل وحدة الكمية مع رقمها وخانات التوقيع والمصدر', () => {
    const m = model()
    expect(m.rows[0].qtyLabel).toBe('3 علبة')
    expect(m.signatureBlocks?.[1].dataUrl).toBe(PNG)
    expect(m.meta?.[0]).toEqual({ label: 'المصدر', value: 'فاتورة SAL-1' })
    expect(m.docTitle).toBe('سند تسليم')
    expect(m.documentary, 'سند التسليم مستند توثيقي بلا ذمة').toBe(true)
  })

  it('مستند توثيقي: لا «متبقٍ (آجل)» ولا «مبلغ كتابةً» ولا «إجمالي مستحق» — لا يُقرأ كدين', () => {
    const a4 = buildModelHtml(model(), cur, { ...settings(), showWords: true }, 'a4')
    expect(a4).toContain('رقم المستند')
    expect(a4).not.toContain('رقم الفاتورة')
    expect(a4).not.toContain('المتبقي (آجل)')
    expect(a4).not.toContain('المدفوع')
    expect(a4).not.toContain('المبلغ كتابةً')
    expect(a4).not.toContain('الإجمالي المستحق')
    expect(a4).toContain('قيمة البضاعة المُسلَّمة')
    const thermal = buildModelHtml(model(), cur, { ...settings(), showWords: true }, 'thermal')
    expect(thermal).toContain('رقم المستند')
    expect(thermal).not.toContain('المتبقي (آجل)')
    expect(thermal).not.toContain('المبلغ كتابةً')
    expect(thermal).not.toContain('الإجمالي المستحق')
    /* المستندات الأخرى (الفواتير/الأوامر) لا تتأثر */
    const invoice = buildSimpleDocModel({ ...modelArgs(), documentary: false, signatureBlocks: undefined })
    const invoiceHtml = buildModelHtml(invoice, cur, settings(), 'a4')
    expect(invoiceHtml).toContain('رقم الفاتورة')
    expect(invoiceHtml).toContain('الإجمالي المستحق')
    expect(invoiceHtml).toContain('المتبقي (آجل)')
  })

  it('A4 يطبع التوقيع المرسوم في خانة المستلم، وقالب «إذن تسليم» يخفي الأسعار', () => {
    const a4 = buildModelHtml(model(), cur, settings(), 'a4')
    expect(a4).toContain('data-signature-blocks')
    expect(a4).toContain('المُسلِّم')
    expect(a4).toContain('المستلم')
    expect(a4, 'صورة التوقيع لم تُطبع').toContain(PNG)
    expect(a4).toContain('سعر الوحدة')
    const delivery = buildModelHtml(model(), cur, settings(), 'delivery')
    expect(delivery).toContain('data-signature-blocks')
    expect(delivery, 'قالب إذن التسليم يعرض الأسعار').not.toContain('سعر الوحدة')
    expect(delivery).toContain('3 علبة')
  })

  it('الرول الحراري يطبع خانات التوقيع عند تفعيل showSignatures', () => {
    const html = buildModelHtml(model(), cur, { ...settings(), showSignatures: true }, 'thermal')
    expect(html).toContain('<div class="sigblocks">')
    expect(html).toContain(PNG)
    expect(html).toContain('المستلم')
    const hidden = buildModelHtml(model(), cur, { ...settings(), showSignatures: false }, 'thermal')
    expect(hidden).not.toContain('<div class="sigblocks">')
    expect(hidden).not.toContain(PNG)
    expect(DEFAULT_RECEIPT_SETTINGS.showSignatures, 'الافتراضي: تُطبع خانات التوقيع').toBe(true)
  })

  /* ─── بلاغ المالك 2026-12-07: القوالب المتاحة · بلا طريقة دفع · توقيعات عملية ─── */
  const pageModel = () => buildSimpleDocModel({ ...modelArgs(), paymentLabel: '', refCode: '' })
  const ALL_TEMPLATES = ['thermal', 'a4', 'a5', 'tax', 'compact'] as const

  it('«كميات فقط» طبقة فوق كل قالب: الأسعار والإجماليات مخفية في الحراري وA4 وA5 والضريبي والمختصر', () => {
    for (const template of ALL_TEMPLATES) {
      const html = buildModelHtml(pageModel(), cur, { ...settings(), showWords: true }, template, { hidePrices: true })
      expect(html, `${template}: سعر الوحدة`).not.toContain('سعر الوحدة')
      expect(html, `${template}: × السعر`).not.toContain('× السعر')
      expect(html, `${template}: قيمة البضاعة`).not.toContain('قيمة البضاعة المُسلَّمة')
      expect(html, `${template}: الإجمالي المستحق`).not.toContain('الإجمالي المستحق')
      expect(html, `${template}: المبلغ كتابةً`).not.toContain('المبلغ كتابةً')
      expect(html, `${template}: عمود الإجمالي`).not.toContain('class="amt"')
      expect(html, `${template}: الكمية بالوحدة`).toContain('3 علبة')
      expect(html, `${template}: خانات التوقيع`).toMatch(/data-signature-blocks|class="sigblocks"/)
    }
    /* الطبقة لا تمس القالب ولا النمط: الملكي يبقى ملكيًا، والحراري يبقى حراريًا */
    expect(buildModelHtml(pageModel(), cur, { ...settings(), a4Style: 'royal' }, 'a4', { hidePrices: true })).toContain('sheet royal')
    expect(buildModelHtml(pageModel(), cur, { ...settings(), a4Style: 'ledger' }, 'a4', { hidePrices: true })).toContain('sheet ledger')
    expect(buildModelHtml(pageModel(), cur, settings(), 'thermal', { hidePrices: true })).toContain('الصنف — الكمية')
    expect(buildModelHtml(pageModel(), cur, settings(), 'thermal', { hidePrices: true })).not.toContain('الإجمالي')
    /* بلا الطبقة (أسعار ظاهرة) يبقى القالب كما هو */
    const priced = buildModelHtml(pageModel(), cur, settings(), 'a4')
    expect(priced).toContain('سعر الوحدة')
    expect(priced).toContain('قيمة البضاعة المُسلَّمة')
    /* الفواتير الأخرى لا تتأثر: الطبقة اختيارية */
    const invoice = buildSimpleDocModel({ ...modelArgs(), documentary: false, signatureBlocks: undefined, paymentLabel: 'نقدي', refCode: 'INV-1' })
    const invoiceHtml = buildModelHtml(invoice, cur, settings(), 'a4')
    expect(invoiceHtml).toContain('طريقة الدفع')
    expect(invoiceHtml).toContain('مرجع التتبع')
    expect(invoiceHtml).toContain('سعر الوحدة')
  })

  it('سند التسليم بلا «طريقة دفع» ولا «مرجع تتبع» مكرر في كل القوالب', () => {
    for (const template of [...ALL_TEMPLATES, 'delivery'] as const) {
      const html = buildModelHtml(pageModel(), cur, settings(), template, template === 'delivery' ? undefined : { hidePrices: true })
      expect(html, `${template}: طريقة الدفع`).not.toContain('طريقة الدفع')
      expect(html, `${template}: مرجع التتبع`).not.toContain('مرجع التتبع')
      expect(html, `${template}: الرقم`).toContain('DN-0001')
      expect(html, `${template}: رقم المستند`).not.toContain('رقم الفاتورة')
    }
  })

  it('التوقيعات: صف واحد بصندوق ثابت الارتفاع لكل خانة — الموقّعة والفارغة متساويتان، بلا خطوط متقطعة متكدسة', () => {
    const a4 = buildModelHtml(pageModel(), cur, settings(), 'a4', { hidePrices: true })
    expect(a4).toContain('class="siggrid" data-signature-blocks style="grid-template-columns:repeat(2,minmax(0,1fr))"')
    expect(a4.match(/data-signature-box/g)).toHaveLength(2)
    expect(a4).toContain('class="sigrole">توقيع المُسلِّم')
    expect(a4).toContain('class="sigrole">توقيع المستلم')
    expect(a4, 'الصورة المرسومة داخل الصندوق').toContain(`<div class="sigbox" data-signature-box><img class="sigimg" src="${PNG}"`)
    expect(a4, 'خانة المُسلِّم الفارغة صندوق فارغ لا خط').toMatch(/<div class="sigbox" data-signature-box><\/div>/)
    expect(a4, 'لا خطوط متقطعة على العناصر الداخلية').not.toContain('sig-line')
    expect(a4).not.toContain('sig-block')
    expect(a4).toMatch(/\.siggrid \.sigbox \{ height: 24mm;/)
    expect(a4).toMatch(/\.siggrid \{ display: grid; gap: 10mm;/)
    const thermal = buildModelHtml(pageModel(), cur, settings(), 'thermal', { hidePrices: true })
    expect(thermal).toContain('<div class="sigblocks">')
    expect(thermal.match(/data-signature-box/g)).toHaveLength(2)
    expect(thermal).not.toContain('sigline')
    expect(thermal).toMatch(/\.sigbox \{ height: (16|13)mm; margin-top: 2mm; border: 1\.5px solid #000;/)
    /* إخفاء التوقيعات من الإعدادات يخفي الصندوقين معًا */
    expect(buildModelHtml(pageModel(), cur, { ...settings(), showSignatures: false }, 'a4', { hidePrices: true })).not.toContain('data-signature-blocks')
  })

  it('الأنماط البطاقية (فاخر/ملكي) لا تطبع «المبلغ كتابةً» للمستند التوثيقي حتى مع إظهار الأسعار', () => {
    for (const a4Style of ['elegant', 'royal', 'modern', 'classic', 'ledger', 'split', 'letter', 'register', 'project', 'compact'] as const) {
      const html = buildModelHtml(pageModel(), cur, { ...settings(), a4Style, showWords: true }, 'a4')
      expect(html, `${a4Style}: المبلغ كتابةً`).not.toContain('المبلغ كتابةً')
      expect(html).toContain('قيمة البضاعة المُسلَّمة')
    }
    const invoice = buildSimpleDocModel({ ...modelArgs(), documentary: false, signatureBlocks: undefined })
    expect(buildModelHtml(invoice, cur, { ...settings(), a4Style: 'royal', showWords: true }, 'a4')).toContain('المبلغ كتابةً')
  })

  it('بادئة ملف PDF لسند التسليم «DN» لا «INV» — والملف يُسمّى برقم السند', () => {
    const captured: { html: string; fileName: string; link?: string }[] = []
    vi.stubGlobal('shopsysPdfShare', vi.fn(async (html: string, fileName: string, link?: string) => { captured.push({ html, fileName, link }); return { ok: true, copied: true } }))
    const toast = { show: vi.fn() }
    shareDocPdfViaWhatsapp({ model: model(), cur, settings: settings(), docLabel: 'سند تسليم', docNumber: 'DN-0007', partyPhone: '0500000000', countryCode: 'SA', shopName: 'اختبار التسليم', toast: toast as never })
    return Promise.resolve().then(() => {
      expect(captured).toHaveLength(1)
      expect(captured[0].fileName).toContain('-DN-')
      expect(captured[0].fileName).not.toContain('INV')
      expect(captured[0].fileName).toContain('DN-0007')
      expect(captured[0].link).toContain('wa.me')
    })
  })
})
