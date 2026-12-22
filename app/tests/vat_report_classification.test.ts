/**
 * البند 5 — الإقرار الضريبي وأهلية خصم المدخلات (الفجوتان 2 و3 في «مراجعة المشاريع وضريبة السعودية»).
 * يثبت بالمتجر الحقيقي (لا بمصفوفة وهمية) أن:
 *  ① ضريبة مدخلات فاتورة شراء السيارات (2102 مديناً، مصدر car_purchase) تُحتسب **مدخلات** لا «مخرجات سالبة»؛
 *  ② ضريبة المدخلات على المصروفات الداخلية لفاتورة البيع (2102 مديناً داخل قيد sale) تُحتسب **مدخلات**
 *     ولا تُنقص المخرجات — والقيد العاكس يُقلب مع أصله؛
 *  ③ السندات على 2102 تبقى تسوية، ومصروف العهدة بضريبة مدخلات يبقى مدخلات، ومرتجع الشراء يُنقص المدخلات؛
 *  ④ القيود اليدوية/البلا مصدر تُعرض اتجاهياً بصف مستقل ولا تُخمَّن نيّتها؛
 *  ⑤ التفصيل (`rows`) يجمع بالقرش إلى البنود، وجدول التصنيف حاصر لكل SourceType.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRawDataStore, EMPTY_EXTENDED } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { vatReport } from '../src/core/financialReports.ts'
import { VAT_SOURCE_BOXES, VAT_SOURCE_LABELS, classifyVatSides, vatBoxOf } from '../src/core/vatClassification.ts'
import { vatInputEvidence, VAT_EVIDENCE_REASON_LABELS } from '../src/core/vatDeductionEvidence.ts'
import type { SourceType } from '../src/core/ledger.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const P = { from: '2026-01-01', to: '2026-12-31' }
const bal2102 = (sourceType: string) => S().journal.filter((e) => e.sourceType === sourceType).reduce((acc, e) => { const l = e.lines.find((x) => x.accountCode === '2102'); return acc + (l ? l.debit - l.credit : 0) }, 0)
const row = (r: ReturnType<typeof vatReport>, sourceType: string) => r.rows.find((x) => x.sourceType === sourceType)

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 15, 12))
  const setup = { ...app.setup, completed: true, countryCode: 'SA', activityId: 'grocery' as const, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false, vatPercent: 15, vatRegistered: true }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({ ...original, currentUserId: null, activeBranchId: null, branches: [], employees: [], projects: [], custodyFiles: [], custodyTxs: [], employeeAdvances: [], projectCosts: [], journal: [], sales: [], items: [], purchases: [], suppliers: [], customers: [], carPurchaseInvoices: [], cars: [], vouchers: [], treasuries: [{ code: '1101', nameAr: 'خزينة', kind: 'cash', isDefault: true }], shifts: [] } as never)
  S().addSupplier({ ...EMPTY_EXTENDED, nameAr: 'معرض النور للسيارات', phone: '', notes: '' })
})
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app); vi.useRealTimers() })

describe('vatReport — تصنيف صريح لمصدر القيد', () => {
  it('① ضريبة مدخلات فاتورة شراء السيارات تُحتسب مدخلات لا مخرجات سالبة', () => {
    S().addCarPurchaseInvoice({ supplierId: S().suppliers[0].id, supplierInvoiceNo: 'INV-77', lines: [{ make: 'تويوتا', model: 'كامري', year: 2022, plateOrVin: 'ر ط ن 1234', odometerKm: 45_000, purpose: 'sale', costMinor: 100_000_00 }], taxPercent: 15, taxRecoverable: true, paidMinor: 115_000_00, treasury: '1101' })
    expect(bal2102('car_purchase')).toBe(15_000_00)
    const r = vatReport(S().journal, P)
    expect(r.outputVatMinor).toBe(0)
    expect(r.inputVatMinor).toBe(15_000_00)
    expect(r.netDueMinor).toBe(-15_000_00)
    expect(row(r, 'car_purchase')).toMatchObject({ box: 'input', entries: 1, debitMinor: 15_000_00, creditMinor: 0, inputMinor: 15_000_00, outputMinor: 0 })
    expect(row(r, 'car_purchase')!.label).toBe(VAT_SOURCE_LABELS.car_purchase)
  })

  it('② ضريبة مدخلات المصروفات الداخلية لفاتورة البيع مدخلاتٌ ولا تُنقص المخرجات، والعكس يُقلب مع أصله', () => {
    const itemId = S().ensureServiceItemForFreeLine({ nameAr: 'خدمة' })
    const sale = S().postSale({
      lines: [{ itemId, nameAr: 'خدمة', qty: 1, unitPriceMinor: 100_000, unitCostMinor: 0, discountPercent: 0, soldByWeight: false }],
      customerId: null, payment: 'cash', treasury: '1101', paidMinor: 115_000, invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false,
      internalExpenses: [{ id: 'n', label: 'نقل', amountMinor: 10_000, accountCode: '5108', settlement: 'paid_now', taxTreatment: 'exclusive', taxPercent: 15, affectsProfit: true, landedCostAllocation: 'none' }],
      documentDate: '2026-03-01',
    })
    // مخرجات 150 على البيع + مدخلات 150 على المصروف الداخلي في القيد نفسه
    const l = S().journal.find((e) => e.id === sale.journalEntryId)!.lines.find((x) => x.accountCode === '2102')!
    expect(l.credit).toBe(15_000)
    const debitLine = S().journal.find((e) => e.id === sale.journalEntryId)!.lines.filter((x) => x.accountCode === '2102')
    expect(debitLine.reduce((a, x) => a + x.debit, 0)).toBe(1_500)
    const r = vatReport(S().journal, P)
    expect(r.outputVatMinor).toBe(15_000)
    expect(r.inputVatMinor).toBe(1_500)
    expect(r.netDueMinor).toBe(13_500)
    expect(row(r, 'sale')).toMatchObject({ box: 'mixed', entries: 1, debitMinor: 1_500, creditMinor: 15_000, outputMinor: 15_000, inputMinor: 1_500 })
    // قيد عاكس حقيقي للفاتورة (مسار «تعديل الفاتورة» ينتج قيداً عاكساً sourceType:'reversal' مرتبطاً بأصله):
    // دائن 2102 الأصلي (مخرجات) يُخصم من المخرجات، ومدين 2102 (مدخلات المصروف) يُخصم من المدخلات
    const original = S().journal.find((e) => e.id === sale.journalEntryId)!
    const reversedEntry = {
      ...original, id: 9999, entryNumber: 9999, date: '2026-03-02', sourceType: 'reversal' as const, reversesEntryId: original.id,
      description: 'قيد عاكس', lines: original.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })),
    }
    const r2 = vatReport([...S().journal, reversedEntry], P)
    expect(r2.outputVatMinor).toBe(0)
    expect(r2.inputVatMinor).toBe(0)
    // الصفوف تُجمَّع بالمصدر الاقتصادي (sale) لا بـ«reversal» — فلا صف عاكس مستقل يخفي الأثر
    expect(r2.rows.some((x) => x.sourceType === 'reversal')).toBe(false)
    // الطرفان الخامان يتبادلان (مدين 1500+15000 = دائن 15000+1500) والأثر الصافي صفر في البندين
    expect(row(r2, 'sale')).toMatchObject({ entries: 2, debitMinor: 16_500, creditMinor: 16_500, outputMinor: 0, inputMinor: 0 })
    // ومرتجع مبيعات حقيقي: يُنقص المخرجات فقط (وليس المصروف الداخلي — يُعالَج بتسوية مصروف مستقلة)
    const ret = S().postSaleReturn({ saleId: sale.id, lineSpecs: [{ lineIndex: 0, qty: 1, condition: 'resellable' }], refund: 'cash', reason: 'اختبار', treasury: '1101' } as never)
    expect(ret.journalEntryId).toBeTruthy()
    const rLive = vatReport(S().journal, P)
    expect(rLive.outputVatMinor).toBe(0)
    expect(rLive.inputVatMinor).toBe(1_500)
    expect(row(rLive, 'sale_return')).toMatchObject({ box: 'output', outputMinor: -15_000 })
  })

  it('③ السندات على 2102 تسوية، ومصروف العهدة بضريبة مدخلات مدخلات، ومرتجع الشراء يُنقص المدخلات', () => {
    S().postVoucher({ kind: 'payment', treasury: '1101', counterAccountCode: '2102', amountMinor: 5_000, description: 'سداد إقرار' })
    const r = vatReport(S().journal, P)
    expect(r).toMatchObject({ outputVatMinor: 0, inputVatMinor: 0, settledMinor: 5_000, netDueMinor: 0, remainingMinor: -5_000 })
    expect(row(r, 'payment_voucher')).toMatchObject({ box: 'settlement', settledMinor: 5_000 })
    // سند صرف بلا عهدة لكن مدين 2102 (مصروف عليه ضريبة): يبقى «تسوية» كما كان — لا يُعاد تصنيفه بلا دليل
    expect(vatBoxOf('payment_voucher')).toBe('settlement')
    // مرتجع شراء: 2102 دائن ⇒ يُنقص المدخلات
    expect(vatBoxOf('purchase_return')).toBe('input')
    expect(classifyVatSides('input', { debit: 0, credit: 700 })).toEqual({ output: 0, input: -700, settled: 0 })
  })

  it('④ القيود اليدوية/البلا مصدر اتجاهية بصف مستقل ولا تُخمَّن نيّتها', () => {
    S().postManualEntry({ date: '2026-05-01', description: 'قيد يدوي', lines: [{ accountCode: '2102', debit: 1_000, credit: 0 }, { accountCode: '5108', debit: 0, credit: 1_000 }] })
    const r = vatReport(S().journal, P)
    expect(row(r, 'manual')).toMatchObject({ box: 'directional', entries: 1, inputMinor: 1_000, outputMinor: 0 })
    expect(r.inputVatMinor).toBe(1_000)
    // قيد بلا sourceType (بيانات خارجية)
    const unsourced = { ...S().journal[0], id: 999, sourceType: undefined } as never
    const r2 = vatReport([...S().journal, unsourced], P)
    expect(r2.rows.find((x) => x.sourceType === null)).toMatchObject({ box: 'directional', entries: 1, inputMinor: 1_000 })
    expect(r2.inputVatMinor).toBe(2_000)
  })

  it('⑤ التفصيل يجمع بالقرش إلى البنود وجدول التصنيف حاصر لكل SourceType', () => {
    const itemId = S().ensureServiceItemForFreeLine({ nameAr: 'خدمة' })
    S().postSale({ lines: [{ itemId, nameAr: 'خدمة', qty: 1, unitPriceMinor: 100_000, unitCostMinor: 0, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', treasury: '1101', paidMinor: 115_000, invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false, documentDate: '2026-03-01' })
    S().postVoucher({ kind: 'payment', treasury: '1101', counterAccountCode: '2102', amountMinor: 2_000, description: 'سداد' })
    S().addCarPurchaseInvoice({ supplierId: S().suppliers[0].id, lines: [{ make: 'أ', model: 'ب', year: 2020, plateOrVin: 'T-1', odometerKm: 0, purpose: 'sale', costMinor: 10_000_00 }], taxPercent: 15, taxRecoverable: true, paidMinor: 11_500_00, treasury: '1101' })
    const r = vatReport(S().journal, P)
    expect(r.rows.reduce((a, x) => a + x.outputMinor, 0)).toBe(r.outputVatMinor)
    expect(r.rows.reduce((a, x) => a + x.inputMinor, 0)).toBe(r.inputVatMinor)
    expect(r.rows.reduce((a, x) => a + x.settledMinor, 0)).toBe(r.settledMinor)
    expect(r.netDueMinor).toBe(r.outputVatMinor - r.inputVatMinor)
    expect(r.remainingMinor).toBe(r.netDueMinor - r.settledMinor)
    // حصرية الجدول: كل SourceType مصنَّف وبعنوان
    const allTypes = Object.keys(VAT_SOURCE_BOXES) as SourceType[]
    for (const t of allTypes) { expect(VAT_SOURCE_BOXES[t], t).toBeTruthy(); expect(VAT_SOURCE_LABELS[t], t).toBeTruthy() }
    expect(new Set(allTypes).size).toBe(allTypes.length)
    // بلا تصنيف لا يسقط شيء في «المخرجات»
    expect(Object.values(VAT_SOURCE_BOXES)).not.toContain(undefined)
  })
})

describe('vatInputEvidence — مراجعة أدلة خصم المدخلات من السجلات فقط (بلا تخمين وبلا تعديل)', () => {
  const ctx = (patch: Partial<Parameters<typeof vatInputEvidence>[2]> = {}) => ({
    suppliers: S().suppliers, purchases: S().purchases, carPurchaseInvoices: S().carPurchaseInvoices, projectCosts: S().projectCosts, custodyTxs: S().custodyTxs, businessCanRecoverInputTax: true, ...patch,
  })
  const addItem = (sku: string) => {
    S().addItem({ nameAr: `صنف ${sku}`, sku, barcodes: [], categoryId: 0, baseUnit: 'قطعة', costMinor: 1000, stockQty: 100, priceMinor: 1500, minQty: 0 } as never)
    return S().items.find((i) => i.sku === sku)!
  }
  const totals = (r: ReturnType<typeof vatInputEvidence>, v: ReturnType<typeof vatReport>) => {
    expect(r.totalInputMinor).toBe(v.inputVatMinor)
    expect(r.documentedMinor + r.needsReviewMinor + r.unverifiableMinor + r.reductionsMinor).toBe(v.inputVatMinor)
  }

  it('⑥ فاتورة شراء برقم ضريبي للمورد ومرجع مستند ⇒ موثّق؛ ومجموع الأدلة = بند المدخلات بالقرش', () => {
    const supplier = S().suppliers[0]
    useRawDataStore.setState({ suppliers: [{ ...supplier, taxNumber: '300000123456789' }] } as never)
    const item = addItem('A1')
    S().postPurchase({ supplierId: supplier.id, supplierInvoiceNumber: 'INV-100', date: '2026-02-01', lines: [{ itemId: item.id, qty: 10, unitPriceMinor: 10_000, vatPercent: 15, inputVatMinor: 15_000 }], expenses: [], paidMinor: 115_000, treasury: '1101', notes: '' } as never)
    const v = vatReport(S().journal, P), r = vatInputEvidence(S().journal, P, ctx())
    expect(v.inputVatMinor).toBe(15_000)
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({ sourceType: 'purchase', status: 'documented', reasons: [], documentReference: 'INV-100', inputMinor: 15_000 })
    expect(r.documentedMinor).toBe(15_000)
    totals(r, v)
  })

  it('⑦ فاتورة شراء بلا رقم ضريبي للمورد وبلا مرجع مستند ⇒ يحتاج مراجعة بسببين صريحين، ولا يُختلق مرجع', () => {
    const supplier = S().suppliers[0] // taxNumber ''
    const item = addItem('A2')
    S().postPurchase({ supplierId: supplier.id, date: '2026-02-02', lines: [{ itemId: item.id, qty: 1, unitPriceMinor: 10_000, vatPercent: 15, inputVatMinor: 1_500 }], expenses: [], paidMinor: 11_500, treasury: '1101', notes: '' } as never)
    const r = vatInputEvidence(S().journal, P, ctx())
    expect(r.items[0]).toMatchObject({ status: 'needs_review', documentReference: null, reasons: ['document_reference_missing', 'supplier_tax_number_missing'] })
    expect(r.needsReviewMinor).toBe(1_500)
    expect(r.documentedMinor).toBe(0)
    for (const code of r.items[0].reasons) expect(VAT_EVIDENCE_REASON_LABELS[code]).toBeTruthy()
    totals(r, vatReport(S().journal, P))
  })

  it('⑧ فاتورة سيارات بضريبة مدخلات: موثّقة بمرجع المورد ورقمه الضريبي، وناقصة بلا مرجع', () => {
    useRawDataStore.setState({ suppliers: [{ ...S().suppliers[0], taxNumber: '310000987654321' }] } as never)
    S().addCarPurchaseInvoice({ supplierId: S().suppliers[0].id, supplierInvoiceNo: 'CINV-9', lines: [{ make: 'أ', model: 'ب', year: 2020, plateOrVin: 'V-1', odometerKm: 0, purpose: 'sale', costMinor: 10_000_00 }], taxPercent: 15, taxRecoverable: true, paidMinor: 11_500_00, treasury: '1101' })
    S().addCarPurchaseInvoice({ supplierId: null, lines: [{ make: 'ج', model: 'د', year: 2021, plateOrVin: 'V-2', odometerKm: 0, purpose: 'sale', costMinor: 20_000_00 }], taxPercent: 15, taxRecoverable: true, paidMinor: 23_000_00, treasury: '1101' })
    const r = vatInputEvidence(S().journal, P, ctx())
    expect(r.items.map((i) => [i.documentReference, i.status, i.reasons])).toEqual([
      ['CINV-9', 'documented', []],
      [null, 'needs_review', ['document_reference_missing', 'supplier_not_recorded']],
    ])
    totals(r, vatReport(S().journal, P))
  })

  it('⑨ مصروف عهدة بضريبة مدخلات: المرجع محفوظ لكن رقم المورد غير منمذج ⇒ يحتاج مراجعة بسبب واحد', () => {
    useRawDataStore.setState({ ...S(), employees: [{ id: 1, nameAr: 'موظف', active: true }], projects: [{ id: 1, code: 'P', nameAr: 'مشروع', status: 'active' }] } as never)
    const f = S().openCustodyFile({ employeeId: 1, projectId: 1, reason: 'موقع', notes: '' })
    S().fundCustodyFile({ fileId: f.id, amountMinor: 8000, treasury: '1101', description: '' })
    S().postCustodyExpense({ fileId: f.id, amountMinor: 11500, description: 'مواد', allowExcess: true, inputVatMinor: 1500, taxInvoiceRef: 'فاتورة 42', confirmRecoverableVat: true })
    const v = vatReport(S().journal, P), r = vatInputEvidence(S().journal, P, ctx())
    expect(v.inputVatMinor).toBe(1500)
    expect(r.items[0]).toMatchObject({ sourceType: 'payment_voucher', status: 'needs_review', documentReference: 'فاتورة 42', reasons: ['supplier_tax_number_not_captured'] })
    totals(r, v)
  })

  it('⑩ قيد يدوي وضريبة مصروف داخلي لفاتورة البيع: لا مستند في النظام ⇒ غير قابل للتحقق / يحتاج مراجعة، ولا يُحذف من المدخلات', () => {
    S().postManualEntry({ date: '2026-05-01', description: 'قيد يدوي', lines: [{ accountCode: '2102', debit: 1_000, credit: 0 }, { accountCode: '5108', debit: 0, credit: 1_000 }] })
    const itemId = S().ensureServiceItemForFreeLine({ nameAr: 'خدمة' })
    S().postSale({ lines: [{ itemId, nameAr: 'خدمة', qty: 1, unitPriceMinor: 100_000, unitCostMinor: 0, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', treasury: '1101', paidMinor: 115_000, invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false,
      internalExpenses: [{ id: 'n', label: 'نقل', amountMinor: 10_000, accountCode: '5108', settlement: 'paid_now', taxTreatment: 'exclusive', taxPercent: 15, affectsProfit: true, landedCostAllocation: 'none' }], documentDate: '2026-03-01' })
    const v = vatReport(S().journal, P), r = vatInputEvidence(S().journal, P, ctx())
    expect(v.inputVatMinor).toBe(2_500)
    expect(r.unverifiableMinor).toBe(1_000)
    expect(r.needsReviewMinor).toBe(1_500)
    expect(r.items.find((i) => i.sourceType === 'manual')).toMatchObject({ status: 'unverifiable', reasons: ['no_source_document'], documentReference: null })
    expect(r.items.find((i) => i.sourceType === 'sale')).toMatchObject({ status: 'needs_review', reasons: ['document_reference_missing', 'supplier_not_recorded'] })
    totals(r, v)
  })

  it('⑪ قيد عاكس لفاتورة الشراء يُطرح كتخفيض بلا حاجة لدليل، وإعدادات منشأة غير مؤهلة تُعلَّم على كل بند (حارس)', () => {
    useRawDataStore.setState({ suppliers: [{ ...S().suppliers[0], taxNumber: '300000123456789' }] } as never)
    const item = addItem('A3')
    const purchase = S().postPurchase({ supplierId: S().suppliers[0].id, supplierInvoiceNumber: 'INV-300', date: '2026-02-03', lines: [{ itemId: item.id, qty: 10, unitPriceMinor: 10_000, vatPercent: 15, inputVatMinor: 15_000 }], expenses: [], paidMinor: 115_000, treasury: '1101', notes: '' } as never)
    const original = S().journal.find((e) => e.id === purchase.journalEntryId)!
    const reversed = { ...original, id: 9999, entryNumber: 9999, date: '2026-02-04', sourceType: 'reversal' as const, reversesEntryId: original.id, lines: original.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })) }
    const journal = [...S().journal, reversed]
    const v = vatReport(journal, P), r = vatInputEvidence(journal, P, ctx())
    expect(v.inputVatMinor).toBe(0)
    expect(r.reductionsMinor).toBe(-15_000)
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({ sourceType: 'purchase', status: 'documented' })
    totals(r, v)
    const r2 = vatInputEvidence(S().journal, P, ctx({ businessCanRecoverInputTax: false }))
    expect(r2.items[0].reasons).toEqual(['business_not_eligible'])
    expect(r2.items[0].status).toBe('needs_review')
  })

  it('⑫ سجل مصدر غير موجود أو قديم بلا مرجع: يُعلَّم ولا يُختلق له دليل', () => {
    useRawDataStore.setState({ suppliers: [{ ...S().suppliers[0], taxNumber: '300000123456789' }] } as never)
    const item = addItem('A4')
    S().postPurchase({ supplierId: S().suppliers[0].id, supplierInvoiceNumber: 'INV-400', date: '2026-02-04', lines: [{ itemId: item.id, qty: 1, unitPriceMinor: 10_000, vatPercent: 15, inputVatMinor: 1_500 }], expenses: [], paidMinor: 11_500, treasury: '1101', notes: '' } as never)
    // نفس القيد لكن السياق بلا السجل المصدر ⇒ record_not_found (لا يُستعار مرجع سجل آخر)
    const empty = ctx({ purchases: [] })
    const r = vatInputEvidence(S().journal, P, empty)
    expect(r.items[0]).toMatchObject({ status: 'unverifiable', documentReference: null, reasons: ['record_not_found'] })
    // سجل قديم بلا مرجع (أُزيل الحقل) ⇒ مرجع ناقص، لا قيمة مختلقة
    const legacy = ctx({ purchases: S().purchases.map((p) => ({ ...p, supplierInvoiceNumber: undefined })) })
    const r2 = vatInputEvidence(S().journal, P, legacy)
    expect(r2.items[0]).toMatchObject({ status: 'needs_review', documentReference: null, reasons: ['document_reference_missing'] })
  })
})
