/**
 * محرر سندات التسليم — طلب المالك 2026-12-06:
 * نفس هيئة أمر الشراء وأدواته: السطر الأول يحمل خانة البحث، «تعبئة من» فاتورة
 * بيع/عرض/مشروع، البند الحرّ، المسودات، مفاتيح الطباعة، وحارس التغييرات.
 * ثم دورة الحياة من الواجهة: حفظ ⇒ سجل «مفتوح» ⇒ توقيع المستلم ⇒ «مُسلَّم»،
 * والطباعة من القائمة تُخرج سنداً بلا أسعار وبالتوقيع المرسوم.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { render, fireEvent, cleanup, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))

const { useDataStore } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { DeliveryNotesPage } = await import('../src/ui/pages/DeliveryNotesPage.tsx')
const { ToastHost } = await import('../src/ui/components/ui.tsx')
const { usePrintPreview } = await import('../src/ui/components/printPreviewStore.ts')

afterEach(() => cleanup())

const S = () => useDataStore.getState()
const PNG = 'data:image/png;base64,' + 'AAAA'.repeat(30)
const CUSTOMER = { taxNumber: '', commercialReg: '', email: '', address: 'شارع الملك فهد', city: 'الرياض', postalCode: '', buildingNo: '12', nationalId: '' }

let customerId = 0
let teaId = 0
let saleId = 0

beforeAll(() => {
  localStorage.clear()
  const app = useAppStore.getState()
  useAppStore.setState({
    ...app,
    setup: {
      ...app.setup, completed: true, countryCode: 'SA', activityId: 'grocery', shopName: 'اختبار التسليم',
      ownerName: 'المالك', features: [], modules: ['pos', 'inventory'], accountingMode: 'full',
      vatPercent: 0, taxRegistrationStatus: 'not_registered' as never, requireOpenShiftForSales: false,
    },
  })
  S().addCategory('بضائع', [])
  const categoryId = S().categories[0]?.id ?? 0
  S().addItem({
    nameAr: 'شاي معتّق', sku: 'TEA-1', barcodes: ['622200'], categoryId, baseUnit: 'علبة', extraUnits: [],
    costMinor: 4500, stockQty: 24, priceMinor: 6000, minQty: 2, trackExpiry: false, trackSerial: false,
    warrantyMonths: 0, soldByWeight: false, variantColors: [], variantSizes: [], isActive: true,
  })
  teaId = S().items.find((i) => i.sku === 'TEA-1')!.id
  S().addCustomer({ ...CUSTOMER, nameAr: 'مؤسسة النور', phone: '0500000000', creditLimitMinor: 0, notes: '' } as never)
  customerId = S().customers.at(-1)!.id
  const sale = S().postSale({
    lines: [{ itemId: teaId, nameAr: 'شاي معتّق', qty: 2, unitPriceMinor: 6000, unitCostMinor: 4500, discountPercent: 0, soldByWeight: false }],
    customerId, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false,
  })
  saleId = sale.id
})

const renderPage = () => render(<MemoryRouter><DeliveryNotesPage /><ToastHost /></MemoryRouter>)
const rows = () => [...document.querySelectorAll('tbody tr')] as HTMLTableRowElement[]
const clickText = (pattern: RegExp) => {
  const button = [...document.querySelectorAll('button')].find((b) => pattern.test(b.textContent ?? ''))
  expect(button, `زر غير موجود: ${pattern}`).toBeTruthy()
  fireEvent.click(button!)
}
const openEditor = () => {
  const view = renderPage()
  clickText(/^\s*سند تسليم\s*$/)
  expect(document.querySelector('[data-dn-doc-editor]'), 'المحرر لم يُفتح').toBeTruthy()
  return view
}
const addTeaViaSearch = () => {
  const input = rows()[0].querySelector('.invoice-line-entry-cell input') as HTMLInputElement
  fireEvent.change(input, { target: { value: 'شاي' } })
  const search = document.querySelector('.invoice-search-overlay input') as HTMLInputElement
  fireEvent.focus(search)
  fireEvent.keyDown(search, { key: 'Enter' })
}

describe('قائمة سندات التسليم', () => {
  it('تعرض العنوان وزر الإنشاء وشرح طبيعة السند', () => {
    const view = renderPage()
    expect(document.querySelector('[data-dn-list]'), 'القائمة بلا معرّف').toBeTruthy()
    expect(document.body.textContent).toContain('سندات التسليم')
    expect(document.body.textContent).toContain('دليل تسليم موثَّق')
    expect(document.body.textContent).toContain('لا سندات تسليم بعد')
    view.unmount()
  })
})

describe('محرر سند التسليم — أدوات أمر الشراء نفسها', () => {
  it('يُفتح بلا سطر محتجز: السطر الأول نفسه يحمل خانة البحث ويُضيف الصنف بـ Enter', () => {
    const view = openEditor()
    expect(document.querySelector('[data-dn-lines]'), 'جدول البنود بلا معرّف').toBeTruthy()
    expect(document.querySelector('[data-dn-totals]'), 'لوحة الإجماليات بلا معرّف').toBeTruthy()
    expect(document.querySelector('[data-dn-notes]'), 'لوحة الملاحظات بلا معرّف').toBeTruthy()
    const first = rows()[0]
    expect(first.querySelector('.invoice-line-entry-cell input'), 'أول سطر لا يحمل خانة بحث').toBeTruthy()
    addTeaViaSearch()
    expect(rows()[0].getAttribute('data-line-key'), 'السطر الأول بعد الإضافة ليس سطراً حقيقياً').not.toBeNull()
    expect(document.querySelector('[data-dn-totals]')!.textContent).toContain('1')
    expect(document.body.textContent).toContain('شاي معتّق')
    view.unmount()
  })

  it('يحمل شرح «مستند بلا قيد» ومفتاح إظهار الأسعار وزر البند الحرّ و«تعبئة من»', () => {
    const view = openEditor()
    const text = document.body.textContent ?? ''
    expect(text).toContain('مستند بلا قيد')
    expect(text).toContain('إظهار الأسعار في السند')
    expect(text).toContain('ملاحظات البنود')
    expect(text).toContain('أثر السند على الرصيد')
    expect(document.querySelector('[data-dn-free-line]'), 'زر البند الحرّ غائب').toBeTruthy()
    expect(document.querySelector('[data-fill-from-open]'), 'زر «تعبئة من» غائب').toBeTruthy()
    expect(document.querySelector('[aria-label="تصفية الأصناف بالتصنيف"]'), 'تصفية التصنيف غائبة').toBeTruthy()
    expect(document.querySelector('[aria-label="عنوان التسليم"]'), 'خانة عنوان التسليم غائبة').toBeTruthy()
    expect(document.querySelector('[aria-label="اسم السائق"]'), 'خانة السائق غائبة').toBeTruthy()
    view.unmount()
  })

  it('البند الحرّ يُحرَّر اسمه ووحدته داخل الجدول ويُحسب في الإجماليات', () => {
    const view = openEditor()
    fireEvent.click(document.querySelector('[data-dn-free-line]')!)
    const free = rows().find((r) => r.querySelector('input[placeholder^="اسم البند الحرّ"]'))
    expect(free, 'لم يُضف بند حرّ').toBeTruthy()
    const name = free!.querySelector('input[placeholder^="اسم البند الحرّ"]') as HTMLInputElement
    fireEvent.change(name, { target: { value: 'نقل وتركيب' } })
    expect(document.querySelector('[data-dn-totals]')!.textContent).toContain('1')
    expect((rows().find((r) => r.querySelector('input[placeholder^="اسم البند الحرّ"]'))!.querySelector('input[placeholder^="اسم البند الحرّ"]') as HTMLInputElement).value, 'اسم البند الحرّ لم يُحفظ في السطر').toBe('نقل وتركيب')
    /* الحفظ بسند حرّ: اسم المستلم مطلوب — ثم يُسجَّل البند الحرّ كما كُتب */
    fireEvent.change(document.querySelector('[aria-label="اسم المستلم الحرّ"]')!, { target: { value: 'مستلم نقدي' } })
    clickText(/حفظ سند التسليم/)
    expect(S().deliveryNotes.at(-1)!.lines.some((l) => l.itemId === null && l.nameAr === 'نقل وتركيب' && l.unitAr === 'قطعة'), 'البند الحرّ لم يُحفظ في السند').toBe(true)
    expect(S().deliveryNotes.at(-1)!.customerName).toBe('مستلم نقدي')
    act(() => { useDataStore.setState({ deliveryNotes: [] }) })
    view.unmount()
  })

  it('«تعبئة من» فاتورة بيع: تنسخ البنود وتربط العميل وعنوانه وتسجّل المصدر', () => {
    const view = openEditor()
    fireEvent.click(document.querySelector('[data-fill-from-open]')!)
    const panel = document.querySelector('[data-fill-from-panel]')
    expect(panel, 'لوحة «تعبئة من» لم تُفتح').toBeTruthy()
    expect(panel!.textContent).toContain('فواتير البيع')
    const source = panel!.querySelector(`[data-fill-source="inv-${saleId}"]`) as HTMLButtonElement
    expect(source, 'فاتورة البيع غير معروضة كمصدر').toBeTruthy()
    fireEvent.click(source)
    const totals = document.querySelector('[data-dn-totals]')!.textContent ?? ''
    expect(totals).toContain('2')
    expect(document.body.textContent).toContain('مؤسسة النور')
    expect((document.querySelector('[aria-label="عنوان التسليم"]') as HTMLInputElement).value, 'عنوان التسليم لم يُستمد من بطاقة العميل').toBe('12، شارع الملك فهد، الرياض')
    expect(document.body.textContent, 'المصدر لم يُعرض').toContain('المصدر: فاتورة ')
    view.unmount()
  })
})

describe('دورة الحياة من الواجهة — حفظ ثم توقيع المستلم ثم الطباعة', () => {
  it('الحفظ يسجّل DN-0001 «مفتوحاً» بلا أثر على المخزون أو الرصيد، ثم التوقيع ينقله إلى «مُسلَّم»', () => {
    const stockBefore = S().items.find((i) => i.id === teaId)!.stockQty
    const balanceBefore = S().getCustomerBalance(customerId)
    const view = openEditor()
    fireEvent.click(document.querySelector('[data-fill-from-open]')!)
    fireEvent.click(document.querySelector(`[data-fill-source="inv-${saleId}"]`)!)
    fireEvent.change(document.querySelector('[aria-label="ملاحظات التسليم"]')!, { target: { value: 'سُلّمت عند الاستلام' } })
    /* «المرجع» — خانة أمر الشراء نفسها (رقم أمر شراء العميل / LPO) */
    fireEvent.change(document.querySelector('[data-dn-reference]')!, { target: { value: '  LPO-4417 ' } })
    clickText(/حفظ سند التسليم/)
    expect(document.querySelector('[data-dn-doc-editor]'), 'بقي المحرر مفتوحاً بعد الحفظ').toBeNull()
    const row = document.querySelector('[data-dn-row="DN-0001"]')
    expect(row, 'السند المحفوظ لا يظهر في القائمة').toBeTruthy()
    expect(row!.textContent).toContain('مفتوح')
    expect(row!.textContent).toContain('مؤسسة النور')
    expect(row!.textContent, 'المرجع يظهر في سطر القائمة').toContain('#LPO-4417')
    expect(S().deliveryNotes).toHaveLength(1)
    expect(S().deliveryNotes[0]).toMatchObject({ status: 'open', customerId, notes: 'سُلّمت عند الاستلام', source: { kind: 'invoice', id: saleId }, reference: 'LPO-4417' })
    expect(S().deliveryNotes[0].lines).toHaveLength(1)
    expect(S().deliveryNotes[0].customerContactHistory?.length).toBe(1)
    expect(S().items.find((i) => i.id === teaId)!.stockQty, 'حفظ السند حرّك المخزون').toBe(stockBefore)
    expect(S().getCustomerBalance(customerId), 'حفظ السند حرّك الرصيد').toBe(balanceBefore)

    /* توقيع المستلم: الاسم + الهوية + التوقيع المرسوم */
    const ctx = { beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, clearRect() {} }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(PNG)
    fireEvent.click(document.querySelector('[data-dn-sign="DN-0001"]')!)
    const pad = document.querySelector('[data-dn-signature]')
    expect(pad, 'لوحة التوقيع لم تُفتح').toBeTruthy()
    fireEvent.change(pad!.querySelector('[aria-label="اسم المستلم"]')!, { target: { value: 'سالم العتيبي' } })
    fireEvent.change(pad!.querySelector('[aria-label="رقم هوية المستلم"]')!, { target: { value: '1098765432' } })
    const saveBeforeDraw = [...pad!.querySelectorAll('button')].find((b) => /حفظ التوقيع/.test(b.textContent ?? '')) as HTMLButtonElement
    expect(saveBeforeDraw.disabled, 'زر الحفظ مفعّل قبل رسم التوقيع').toBe(true)
    const canvas = pad!.querySelector('canvas')!
    fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10 })
    fireEvent.pointerMove(canvas, { clientX: 40, clientY: 30 })
    fireEvent.pointerUp(canvas, { clientX: 40, clientY: 30 })
    expect(saveBeforeDraw.disabled, 'رسم التوقيع لم يُفعّل زر الحفظ').toBe(false)
    fireEvent.click(saveBeforeDraw)
    expect(S().deliveryNotes[0]).toMatchObject({ status: 'delivered', receiverName: 'سالم العتيبي', receiverIdNumber: '1098765432', receiverSignatureDataUrl: PNG })
    expect(S().deliveryNotes[0].signedAt).toBeTruthy()
    expect(document.querySelector('[data-dn-signature]'), 'لوحة التوقيع لم تُغلق').toBeNull()
    const signedRow = document.querySelector('[data-dn-row="DN-0001"]')!
    expect(signedRow.textContent).toContain('مُسلَّم')
    expect(signedRow.textContent).toContain('سالم العتيبي')
    expect(document.querySelector('[data-dn-sign="DN-0001"]'), 'زر التوقيع ما زال ظاهراً بعد التسليم').toBeNull()
    vi.restoreAllMocks()
    view.unmount()
  })

  it('الطباعة من القائمة: السند يتبع قالب الطباعة الدائم (A4 بالنمط المختار) ويخفي الأسعار كطبقة، وبرّد ما لا يخص التسليم', () => {
    /* بلاغ المالك 2026-12-07: «لا تتبع القوالب المتاحة للفاتورة وثابتة عند قالب واحد» — كان ثابتًا على A4 كلاسيكي/قالب إذن التسليم */
    const originalReceipt = useAppStore.getState().receipt
    act(() => { useAppStore.setState({ receipt: { ...originalReceipt, defaultTemplate: 'a4', a4Style: 'royal', showWords: true } }) })
    const view = renderPage()
    const printButton = document.querySelector('[data-dn-row="DN-0001"] button[title="معاينة وطباعة السند"]') as HTMLButtonElement
    expect(printButton, 'زر الطباعة غائب').toBeTruthy()
    fireEvent.click(printButton)
    const preview = usePrintPreview.getState()
    expect(preview.open, 'المعاينة لم تُفتح').toBe(true)
    const html = preview.handle?.html ?? ''
    expect(html).toContain('سند تسليم')
    expect(html).toContain('DN-0001')
    expect(html, 'نمط A4 الدائم (ملكي) لم يُتبع').toContain('sheet royal')
    expect(html).toContain('data-signature-blocks')
    expect(html, 'خانتا التوقيع بصندوق ثابت الارتفاع').toMatch(/data-signature-box[\s\S]*data-signature-box/)
    expect(html).toContain(PNG)
    expect(html).toContain('سالم العتيبي')
    expect(html, 'سند كميات فقط يعرض الأسعار').not.toContain('سعر الوحدة')
    expect(html, 'سند كميات فقط يعرض قيمة البضاعة').not.toContain('قيمة البضاعة المُسلَّمة')
    expect(html, 'لا «مبلغ كتابةً» في مستند توثيقي').not.toContain('المبلغ كتابةً')
    expect(html, 'سند تسليم بلا «طريقة دفع»').not.toContain('طريقة الدفع')
    expect(html, 'لا «مرجع تتبع» مكررًا مع رقم المستند').not.toContain('مرجع التتبع')
    expect(html).toContain('فاتورة ')
    expect(html, 'المرجع يُطبع في بيانات السند').toContain('LPO-4417')
    usePrintPreview.getState().closePreview()
    view.unmount()
    act(() => { useAppStore.setState({ receipt: originalReceipt }) })
  })

  it('صورة توقيع المستخدم الحالي في خانة المُسلِّم دون تعديل السند التاريخي', () => {
    const senderPng = 'data:image/png;base64,' + 'BBBB'.repeat(30)
    const originalPrefs = S().userPrefs
    const before = JSON.stringify(S().deliveryNotes[0])
    const originalReceipt = useAppStore.getState().receipt
    act(() => { S().updateMyPreferences({ signatureImageDataUrl: senderPng }); useAppStore.setState({ receipt: { ...originalReceipt, defaultTemplate: 'a4', showSignatures: true } }) })
    const view = renderPage()
    fireEvent.click(document.querySelector('[data-dn-row="DN-0001"] button[title="معاينة وطباعة السند"]')!)
    const html = usePrintPreview.getState().handle?.html ?? ''
    expect(html).toContain(senderPng)
    expect(html).toContain('المستخدم الحالي عند الطباعة')
    expect(html).toContain(PNG)
    expect(JSON.stringify(S().deliveryNotes[0])).toBe(before)
    usePrintPreview.getState().closePreview()
    view.unmount()
    act(() => { useDataStore.setState({ userPrefs: originalPrefs }); useAppStore.setState({ receipt: originalReceipt }) })
  })

  it('الطباعة من القائمة بالقالب الحراري الدائم: نفس المحتوى بلا أسعار وخانتا توقيع متساويتان', () => {
    const originalReceipt = useAppStore.getState().receipt
    act(() => { useAppStore.setState({ receipt: { ...originalReceipt, defaultTemplate: 'thermal', showWords: true } }) })
    const view = renderPage()
    fireEvent.click(document.querySelector('[data-dn-row="DN-0001"] button[title="معاينة وطباعة السند"]')!)
    const html = usePrintPreview.getState().handle?.html ?? ''
    expect(html).toContain('<div class="sigblocks">')
    expect(html.match(/data-signature-box/g)).toHaveLength(2)
    expect(html).toContain(PNG)
    expect(html, 'رأس الجدول بلا «السعر» في مستند كميات فقط').toContain('الصنف — الكمية')
    expect(html).not.toContain('× السعر')
    expect(html).not.toContain('الإجمالي')
    expect(html).not.toContain('طريقة الدفع')
    expect(html).not.toContain('مرجع التتبع')
    usePrintPreview.getState().closePreview()
    view.unmount()
    act(() => { useAppStore.setState({ receipt: originalReceipt }) })
  })

  it('الطباعة مع إظهار الأسعار تعرض الأسعار وقيمة البضاعة، والإلغاء ثم إعادة الفتح من القائمة', () => {
    const note = S().deliveryNotes[0]
    const originalReceipt = useAppStore.getState().receipt
    act(() => {
      useDataStore.setState({ deliveryNotes: S().deliveryNotes.map((n) => (n.id === note.id ? { ...n, showPrices: true } : n)) })
      useAppStore.setState({ receipt: { ...originalReceipt, defaultTemplate: 'a4' } })
    })
    const view = renderPage()
    fireEvent.click(document.querySelector('[data-dn-row="DN-0001"] button[title="معاينة وطباعة السند"]')!)
    const html = usePrintPreview.getState().handle?.html ?? ''
    expect(html).toContain('سعر الوحدة')
    expect(html).toContain('قيمة البضاعة المُسلَّمة')
    expect(html, 'مستند توثيقي يظهر «متبقٍ (آجل)»').not.toContain('المتبقي (آجل)')
    usePrintPreview.getState().closePreview()
    /* السند المُسلَّم: لا تعديل ولا حذف؛ الإلغاء جائز ثم إعادة الفتح */
    expect(document.querySelector('[data-dn-row="DN-0001"] button[title="تعديل السند"]'), 'سند مُسلَّم قابل للتعديل من القائمة').toBeNull()
    expect(document.querySelector('[data-dn-row="DN-0001"] button[title="حذف السند"]'), 'سند مُسلَّم قابل للحذف').toBeNull()
    fireEvent.click(document.querySelector('[data-dn-row="DN-0001"] button[title="إلغاء السند"]')!)
    expect(S().deliveryNotes[0].status).toBe('cancelled')
    fireEvent.click([...document.querySelectorAll('[data-dn-row="DN-0001"] button')].find((b) => /إعادة فتح/.test(b.textContent ?? ''))!)
    expect(S().deliveryNotes[0].status).toBe('open')
    view.unmount()
    act(() => { useAppStore.setState({ receipt: originalReceipt }) })
  })

  it('المسودات: حفظ مسودة بنوع مستقل تستعاد من زر «المسودات»', () => {
    const view = openEditor()
    addTeaViaSearch()
    clickText(/حفظ مسودة/)
    const draft = S().advancedInvoiceDrafts.find((d) => d.kind === 'delivery_note')
    expect(draft, 'لم تُحفظ مسودة سند التسليم').toBeTruthy()
    expect(draft!.name).toContain('مسودة سند تسليم')
    expect(JSON.parse(draft!.payload).lines).toHaveLength(1)
    fireEvent.click(document.querySelector('button[aria-label="إغلاق المستند"]')!)
    /* حارس التغييرات: لا شيء غير محفوظ بعد حفظ المسودة ⇒ يغلق بلا حوار */
    expect(document.querySelector('[data-dn-doc-editor]'), 'المحرر لم يُغلق').toBeNull()
    expect(document.body.textContent).toContain('المسودات (1)')
    view.unmount()
  })
})
