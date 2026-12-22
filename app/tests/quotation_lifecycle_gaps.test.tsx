/**
 * سد فجوات عروض الأسعار التسع (طلب المالك 2026-12-06):
 *  1) ربط الفاتورة بالعرض (sourceQuotationId) ومنع الفوترة المزدوجة
 *  2) تعديل بعد التقديم بسبب + لقطة في سجل العرض + تدقيق التعديل وتغيير الحالة
 *  3) إعادة فتح won/lost بقرار صريح + سبب خسارة إلزامي (lost→won المباشر يبقى مرفوضاً)
 *  4) انتهاء صلاحية مشتق + تنبيه + فلتر
 *  5) نسخ عرض · تصدير Excel/CSV · تقرير عروض
 *  6) مندوب مسؤول · 7) تاريخ قابل للإدخال · 9) خصم سطر/مستند · قوالب شروط · قبول العميل · عملات
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { computeTotals } from '../src/core/pos.ts'
import { todayLocalIso } from '../src/core/time.ts'
import {
  quotationTotals, quotationLineAllocations, quotationLineNetMinor, quotationLineDiscountMinor, quotationExpired, quotationExpiringWithin, invoicedQuotationIds,
  QUOTATION_TRANSITIONS, QUOTATION_LOST_REASON_LABELS, validateQuotation, quotationCurrency,
  type Quotation, type QuotationLine,
} from '../src/core/contracting.ts'
import { assertQuotationInvoiceTotals, quotationInvoicePrices } from '../src/core/quotationToInvoice.ts'
import { quotationReportModel, quotationExportRows, quotationExcelXml, quotationWinRate } from '../src/core/quotationReport.ts'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { QuotationsPage } from '../src/ui/pages/QuotationsPage.tsx'
import { AdvancedSalesInvoicePage } from '../src/ui/pages/AdvancedSalesInvoicePage.tsx'
import { ToastHost } from '../src/ui/components/ui.tsx'
import { usePrintPreview } from '../src/ui/components/printPreviewStore.ts'

vi.mock('../src/data/invoiceCommitLock.ts', () => ({ withInvoiceCommitLock: async (_refresh: unknown, commit: () => unknown) => commit() }))
const initial = useRawDataStore.getState(), app = useAppStore.getState()
const S = () => useRawDataStore.getState()
const line = (over: Partial<QuotationLine> = {}): QuotationLine => ({ nameAr: 'أعمال', descriptionAr: 'أعمال الحفر', qty: 10, unitAr: 'م2', unitPriceMinor: 10000, estCostMinor: 6000, vatPercent: 15, taxIncluded: false, ...over })
const baseQuote = (over: Partial<Quotation> = {}): Quotation => ({
  id: 7, quoteNumber: 'QT-0007', kind: 'quotation', clientName: 'شركة النور', clientId: 9901, titleAr: 'تشطيب فيلا', date: '2026-11-01', validUntil: '2027-06-30',
  lines: [line()], status: 'draft', notes: 'شروط', projectId: null, winProbability: 50, bidBondMinor: 0, ...over,
})
const employee = { nameAr: 'أحمد المندوب', phone: '', jobTitle: 'مندوب', roleId: null, hireDate: '2026-10-01', baseSalaryMinor: 0, allowancesMinor: 0, active: true, notes: '', taxNumber: '', commercialReg: '', email: '', address: '', city: '', postalCode: '', buildingNo: '', nationalId: '' }
const iso = (daysFromToday: number) => { const d = new Date(`${todayLocalIso()}T00:00:00`); d.setDate(d.getDate() + daysFromToday); return todayLocalIso(d) }

beforeEach(() => {
  vi.restoreAllMocks()
  useAppStore.getState().setActiveBranchContext(null)
  const setup = { ...app.setup, completed: true, countryCode: 'SA' as const, activityId: 'contracting' as const, modules: ['contracting', 'inventory', 'purchases'] as typeof app.setup.modules, requireOpenShiftForSales: false, vatPercent: 15, taxRegistrationStatus: 'registered' as const }
  useAppStore.setState({ companySetup: setup, setup, receipt: { ...app.receipt, silentPrint: false }, quotationTerms: [] })
  useRawDataStore.setState({ ...initial, branches: [], activeBranchId: null, currentUserId: null, quotations: [baseQuote()], customers: [{ ...EMPTY_EXTENDED, id: 9901, nameAr: 'شركة النور', phone: '', creditLimitMinor: 0, notes: '' }], employees: [], sales: [], advancedInvoiceDrafts: [], items: [], projects: [], boqItems: [], auditLog: [] })
})
afterEach(() => { cleanup(); usePrintPreview.getState().closePreview(); useRawDataStore.setState(initial); useAppStore.setState(app) })
const mount = () => render(<MemoryRouter><QuotationsPage /><ToastHost /></MemoryRouter>)
const openEditor = () => fireEvent.click(screen.getByRole('button', { name: /عرض \/ مناقصة/ }))
const post = () => fireEvent.click(screen.getByRole('button', { name: /حفظ وترحيل/ }))
/** صف العرض في القائمة برقمه — القائمة مرتبة بالتاريخ فيتقدم المنسوخ على الأصل */
const rowOf = (quoteNumber: string) => [...document.querySelectorAll('[data-quotation-preview]')].find((b) => b.closest('tr')?.textContent?.startsWith(quoteNumber))!.closest('tr') as HTMLElement
const pickCustomer = (id: number, query: string) => {
  fireEvent.change(screen.getByLabelText('بحث العميل المسجَّل'), { target: { value: query } })
  fireEvent.click(document.querySelector(`[data-quick-option][data-value="${id}"]`)!)
}

describe('النواة: خصوم البنود والمستند', () => {
  it('بلا خصومات تتطابق الإجماليات التاريخية؛ مع الخصوم تُساوي مجاميع توزيع البنود الإجماليات بالقرش', () => {
    const plain = quotationTotals([line()])
    expect(plain).toEqual({ listMinor: 100000, discountMinor: 0, netMinor: 100000, taxMinor: 15000, grossMinor: 115000 })
    const lines = [line({ discountPercent: 10 }), line({ qty: 3, unitPriceMinor: 3333, vatPercent: 0 })]
    const t = quotationTotals(lines, 5)
    expect(t.listMinor).toBe(109999)
    const docDiscount = t.discountMinor - lines.reduce((s, l) => s + quotationLineDiscountMinor(l), 0)
    expect(docDiscount).toBe(5000) // 5٪ من 99,999 بعد خصم البند
    expect(t.discountMinor).toBe(15000)
    expect(t.netMinor).toBe(t.listMinor - t.discountMinor)
    const allocations = quotationLineAllocations(lines, 5)
    expect(allocations.reduce((s, a) => s + a.netMinor, 0)).toBe(t.netMinor)
    expect(allocations.reduce((s, a) => s + a.totalMinor, 0)).toBe(t.grossMinor)
    expect(allocations.reduce((s, a) => s + a.taxMinor, 0)).toBe(t.taxMinor)
    expect(allocations[1]).toEqual({ listMinor: 9999, discountMinor: 500, netMinor: 9499, taxMinor: 0, totalMinor: 9499 })
    expect(quotationLineNetMinor(line())).toBe(100000)
    expect(quotationLineNetMinor(line({ discountPercent: 10 }))).toBe(90000)
  })
  it('نقل العرض لفاتورة: خصم البند يُطوى في سعر الوحدة وخصم المستند ينتقل لخصم الفاتورة بالقرش', () => {
    const lines = [line({ discountPercent: 10 }), line({ qty: 3, unitPriceMinor: 3333, vatPercent: 0 })]
    const prices = quotationInvoicePrices(lines, true, false, 2)
    const cart = lines.map((l, i) => ({ itemId: i + 1, nameAr: l.nameAr, qty: l.qty, unitPriceMinor: prices[i]!.unitPriceMinor, unitCostMinor: 0, discountPercent: 0, soldByWeight: false, vatPercentOverride: prices[i]!.vatPercentOverride }))
    const totals = assertQuotationInvoiceTotals(lines, 5, cart, 15, false, 2)
    const expected = quotationTotals(lines, 5)
    expect([totals.taxBaseMinor, totals.taxMinor, totals.totalMinor]).toEqual([expected.netMinor, expected.taxMinor, expected.grossMinor])
    expect(() => assertQuotationInvoiceTotals(lines, 5, cart.map((l, i) => (i === 0 ? { ...l, unitPriceMinor: l.unitPriceMinor + 1 } : l)), 15, false, 2)).toThrow(/بدقة/)
    expect(computeTotals(cart, 5, 15, false, 2).totalMinor).toBe(expected.grossMinor)
  })
  it('التحقق يرفض خصوماً خارج النطاق وتاريخاً في المستقبل', () => {
    const base = { titleAr: 'ع', clientName: 'ك', clientId: 1, today: '2026-12-06' }
    expect(validateQuotation({ ...base, lines: [line({ discountPercent: 120 })], date: '2026-01-01' })).toEqual([expect.stringContaining('خصم بند')])
    expect(validateQuotation({ ...base, lines: [line()], discountPercent: -1, date: '2026-01-01' })).toEqual([expect.stringContaining('خصم العرض')])
    expect(validateQuotation({ ...base, lines: [line()], date: '2027-01-01' })).toEqual([expect.stringContaining('تاريخ العرض')])
    expect(validateQuotation({ ...base, lines: [line()], date: '2026-12-06' })).toEqual([])
  })
  it('انتهاء الصلاحية مشتق للمسودة والمقدَّم فقط، والفهرس المُفوْتَر من الفواتير', () => {
    expect(quotationExpired(baseQuote({ status: 'submitted', validUntil: '2026-12-01' }), '2026-12-06')).toBe(true)
    expect(quotationExpired(baseQuote({ status: 'won', validUntil: '2026-12-01' }), '2026-12-06')).toBe(false)
    expect(quotationExpiringWithin(baseQuote({ status: 'submitted', validUntil: '2026-12-10' }), '2026-12-06', 7)).toBe(true)
    expect(quotationExpiringWithin(baseQuote({ status: 'submitted', validUntil: '2027-01-10' }), '2026-12-06', 7)).toBe(false)
    expect([...invoicedQuotationIds([{ sourceQuotationId: 7 }, { sourceQuotationId: null }, {}])]).toEqual([7])
    expect(QUOTATION_TRANSITIONS.won).toEqual(['submitted'])
    expect(QUOTATION_TRANSITIONS.lost).toEqual(['submitted'])
    expect(quotationCurrency('usd')?.symbol).toBe('$')
    expect(quotationCurrency('XXX')).toBeUndefined()
  })
})

describe('المستودع: دورة الحياة والتدقيق', () => {
  it('تعديل عرض مقدَّم يطلب سبباً، ويسجَّل بلقطة ما قبله في سجل العرض وفي سجل التدقيق، والمسودة لا تطلب سبباً', () => {
    S().setQuotationStatus(7, 'submitted')
    const before = S()
    expect(() => before.updateQuotation(7, { titleAr: 'عنوان جديد' })).toThrow(/سبب/)
    expect(S().quotations).toBe(before.quotations)
    const updated = before.updateQuotation(7, { titleAr: 'عنوان جديد' }, 'تصحيح العنوان بطلب العميل')
    expect(updated.titleAr).toBe('عنوان جديد')
    expect(updated.status).toBe('submitted')
    expect(updated.events?.at(-1)).toMatchObject({ kind: 'edit', reason: 'تصحيح العنوان بطلب العميل' })
    expect(updated.events?.at(-1)?.snapshot?.titleAr).toBe('تشطيب فيلا')
    expect(S().auditLog.at(-1)?.title).toContain('تعديل عرض السعر QT-0007')
    expect(S().auditLog.at(-1)?.refKey).toBe('quotation:7')
    // تعديل بلا تغيير فعلي لا يضيف حدثاً
    const same = S().updateQuotation(7, { titleAr: 'عنوان جديد' }, 'مرة أخرى')
    expect(same.events).toHaveLength(updated.events?.length ?? 0)
    // تغيير الحالة يُسجَّل أيضاً
    const auditCount = S().auditLog.length
    S().setQuotationStatus(7, 'won')
    expect(S().auditLog.length).toBe(auditCount + 1)
    expect(S().auditLog.at(-1)?.title).toContain('مُقدَّم ← فائز')
    expect(S().quotations[0]?.wonAt).toBeTruthy()
    // المسودة تُعدَّل بحرية
    const fresh = S().addQuotation({ kind: 'quotation', clientName: 'شركة النور', clientId: 9901, titleAr: 'جديد', validUntil: '2027-01-01', notes: '', lines: [line()] })
    expect(fresh.events).toBeUndefined()
    expect(S().updateQuotation(fresh.id, { notes: 'بلا سبب' }).notes).toBe('بلا سبب')
  })
  it('الخسارة تطلب سبباً من القائمة، وlost→won مباشرة مرفوضة، وإعادة الفتح تطلب سبباً', () => {
    S().setQuotationStatus(7, 'submitted')
    expect(() => S().setQuotationStatus(7, 'lost')).toThrow(/سبب خسارة/)
    expect(() => S().setQuotationStatus(7, 'lost', { reason: 'whatever' as never })).toThrow(/سبب خسارة/)
    S().setQuotationStatus(7, 'lost', { reason: 'price', note: 'أعلى بـ12٪' })
    const lost = S().quotations[0]!
    expect(lost).toMatchObject({ status: 'lost', lostReason: 'price', lostNote: 'أعلى بـ12٪' })
    expect(lost.lostAt).toBeTruthy()
    expect(lost.events?.at(-1)).toMatchObject({ kind: 'status', from: 'submitted', to: 'lost', reason: QUOTATION_LOST_REASON_LABELS.price })
    expect(() => S().setQuotationStatus(7, 'won')).toThrow(/لا يمكن الانتقال/)
    expect(() => S().setQuotationStatus(7, 'submitted')).toThrow(/سبب إعادة فتح/)
    S().setQuotationStatus(7, 'submitted', { reason: 'أعاد العميل التفاوض' })
    const reopened = S().quotations[0]!
    expect(reopened.status).toBe('submitted')
    expect(reopened.lostReason).toBeUndefined()
    expect(reopened.lostAt).toBeUndefined()
    expect(reopened.events?.at(-1)).toMatchObject({ kind: 'status', from: 'lost', to: 'submitted', reason: 'أعاد العميل التفاوض' })
    S().setQuotationStatus(7, 'won')
    expect(S().quotations[0]?.status).toBe('won')
  })
  it('الفائز بلا مشروع يُعاد فتحه بسبب؛ الفائز المتحوّل لمشروع لا يُعاد فتحه', () => {
    S().setQuotationStatus(7, 'submitted'); S().setQuotationStatus(7, 'won')
    expect(() => S().setQuotationStatus(7, 'submitted')).toThrow(/سبب إعادة فتح عرض فائز/)
    S().setQuotationStatus(7, 'submitted', { reason: 'تأخر التوقيع' })
    expect(S().quotations[0]?.status).toBe('submitted')
    expect(S().quotations[0]?.wonAt).toBeUndefined()
    useRawDataStore.setState({ quotations: [baseQuote({ status: 'won', projectId: 3 })] })
    expect(() => S().setQuotationStatus(7, 'submitted', { reason: 'محاولة' })).toThrow(/تحوّل لمشروع/)
  })
  it('نسخ عرض: مسودة جديدة بنفس البنود والخصومات والعملة والمندوب، بتاريخ اليوم وصلاحية +شهر، ويربطها بالمصدر', () => {
    S().addEmployee(employee)
    const rep = S().employees.at(-1)!.id
    const source = S().addQuotation({ kind: 'quotation', clientName: 'شركة النور', clientId: 9901, titleAr: 'أصل', validUntil: iso(-1), notes: 'شروط', lines: [line({ discountPercent: 10 })], date: '2026-10-01', discountPercent: 5, salesRepEmployeeId: rep, currency: { code: 'USD', rate: 3.75 } })
    S().setQuotationStatus(source.id, 'submitted')
    const copy = S().duplicateQuotation(source.id)
    expect(copy).toMatchObject({ status: 'draft', titleAr: 'أصل — نسخة', discountPercent: 5, salesRepEmployeeId: rep, currency: { code: 'USD', rate: 3.75 }, copiedFromId: source.id, projectId: null, bidBondMinor: 0, notes: 'شروط' })
    expect(copy.lines).toEqual(source.lines)
    expect(copy.lines[0]?.discountPercent).toBe(10)
    expect(copy.quoteNumber).not.toBe(source.quoteNumber)
    expect(copy.date).toBe(todayLocalIso())
    expect(copy.validUntil > copy.date).toBe(true)
    expect(S().auditLog.at(-1)?.title).toContain('نسخ عرض السعر')
    expect(S().quotations).toHaveLength(3)
  })
  it('تسجيل الإرسال والقبول: لقطات في سجل العرض، والقبول ينقل المقدَّم للفوز', () => {
    expect(() => S().recordQuotationAcceptance(7, { by: 'مدير المشتريات', channel: 'email' })).toThrow(/مقدَّم/)
    S().setQuotationStatus(7, 'submitted')
    S().recordQuotationSend(7, 'whatsapp')
    expect(S().quotations[0]?.events?.at(-1)).toMatchObject({ kind: 'send', channel: 'whatsapp' })
    expect(S().quotations[0]?.events?.at(-1)?.snapshot?.lines).toHaveLength(1)
    expect(() => S().recordQuotationAcceptance(7, { by: '  ', channel: 'email' })).toThrow(/مطلوب/)
    const accepted = S().recordQuotationAcceptance(7, { by: 'مدير المشتريات', channel: 'email', note: 'بريد 2026-12-05' })
    expect(accepted.status).toBe('won')
    expect(accepted.acceptance).toMatchObject({ by: 'مدير المشتريات', channel: 'email', note: 'بريد 2026-12-05' })
    expect(accepted.events?.at(-1)).toMatchObject({ kind: 'acceptance', from: 'submitted', to: 'won' })
    expect(S().auditLog.at(-1)?.title).toContain('قبول العميل')
  })
  it('الإنشاء والتعديل يقبلان التاريخ والمندوب والعملة والخصم ويرفضان المستحيل', () => {
    const args = { kind: 'quotation' as const, clientName: 'شركة النور', clientId: 9901, titleAr: 'x', validUntil: '2027-01-01', notes: '', lines: [line()] }
    expect(() => S().addQuotation({ ...args, date: iso(1) })).toThrow(/تاريخ العرض/)
    expect(() => S().addQuotation({ ...args, salesRepEmployeeId: 999 })).toThrow(/الموظف المسؤول/)
    expect(() => S().addQuotation({ ...args, currency: { code: 'US', rate: 3 } })).toThrow(/ثلاثة أحرف/)
    expect(() => S().addQuotation({ ...args, currency: { code: 'USD', rate: 0 } })).toThrow(/سعر صرف/)
    const q = S().addQuotation({ ...args, lines: [line({ discountPercent: 10 })], date: '2026-10-05', discountPercent: 5, currency: { code: 'usd', rate: 3.75 } })
    expect(q).toMatchObject({ date: '2026-10-05', discountPercent: 5, currency: { code: 'USD', rate: 3.75 } })
    expect(q.lines[0]?.discountPercent).toBe(10)
    expect(S().updateQuotation(q.id, { discountPercent: 150 }).discountPercent).toBe(100)
    expect(S().updateQuotation(q.id, { currency: null }).currency).toBeUndefined()
    expect(() => S().updateQuotation(q.id, { date: iso(1) })).toThrow(/تاريخ العرض/)
  })
  it('التحويل لمشروع بعد الخصومات: قيمة العقد صافية بعد كل الخصومات وبنود جدول الكميات بأسعار صافية', () => {
    const q = S().addQuotation({ kind: 'quotation', clientName: 'شركة النور', clientId: 9901, titleAr: 'خصومات', validUntil: '2027-01-01', notes: '', lines: [line({ discountPercent: 10 }), line({ qty: 5, unitPriceMinor: 20000, vatPercent: 0 })], discountPercent: 10 })
    S().setQuotationStatus(q.id, 'submitted'); S().setQuotationStatus(q.id, 'won')
    const totals = quotationTotals(q.lines, 10)
    const project = S().convertQuotationToProject(q.id, 0)
    expect(project.contractValueMinor).toBe(totals.netMinor)
    const boq = S().boqItems.filter((b) => b.projectId === project.id)
    expect(boq.map((b) => b.unitPriceMinor)).toEqual([8100, 18000])
    expect(boq.reduce((s, b) => s + b.qty * b.unitPriceMinor, 0)).toBe(totals.netMinor)
    expect(project.notes).toContain('خصم مستند 10٪')
    expect(S().quotations.find((x) => x.id === q.id)?.projectId).toBe(project.id)
  })
  it('ربط الفاتورة بالعرض: الترحيل يحفظ sourceQuotationId، والعرض الخاسر أو المُفوْتَر يُرفضان، والفواتير القديمة لا تتأثر', () => {
    const itemId = S().ensureServiceItemForFreeLine({ nameAr: 'أعمال حفر', unitAr: 'م2', priceMinor: 10000 })
    const postSale = (sourceQuotationId?: number) => S().postSale({ lines: [{ itemId, nameAr: 'أعمال حفر', qty: 1, unitPriceMinor: 10000, unitCostMinor: 0, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false, sourceQuotationId })
    const sale = postSale(7)
    expect(sale.sourceQuotationId).toBe(7)
    expect(S().sales[0]?.sourceQuotationId).toBe(7)
    expect(() => postSale(7)).toThrow(/فُوْتِر بالفعل/)
    expect(() => postSale(999)).toThrow(/غير موجود/)
    expect(() => postSale(0)).toThrow(/غير صالح/)
    useRawDataStore.setState({ quotations: [baseQuote({ status: 'lost' })] })
    expect(() => postSale(7)).toThrow(/خاسر/)
    const plain = postSale()
    expect(plain.sourceQuotationId).toBeUndefined()
    expect(invoicedQuotationIds(S().sales).has(7)).toBe(true)
  })
})

describe('الواجهة: القائمة ودورة الحياة', () => {
  it('وسوم القائمة: منتهي/ينتهي قريباً/مُفوْتَر، وتنبيه الصلاحية يفلتر، ووسم «مُقدَّم» مطابق للتسمية', () => {
    useRawDataStore.setState({
      quotations: [baseQuote({ status: 'submitted', validUntil: iso(-1) }), baseQuote({ id: 8, quoteNumber: 'QT-0008', status: 'submitted', validUntil: iso(3), date: '2026-11-02' }), baseQuote({ id: 9, quoteNumber: 'QT-0009', date: '2026-11-03' })],
      sales: [{ id: 1, invoiceNumber: 'S-0001', sourceQuotationId: 9 } as never],
    })
    mount()
    expect(document.querySelectorAll('[data-quotation-preview]')).toHaveLength(3)
    expect(document.querySelectorAll('[data-quotation-expired]')).toHaveLength(1)
    expect(screen.getByText('ينتهي قريباً')).toBeTruthy()
    expect(document.querySelector('[data-quotation-expiry-banner]')?.textContent).toContain('1 عرضاً منتهي الصلاحية')
    expect(document.querySelector('[data-quotation-invoiced]')?.textContent).toContain('S-0001')
    fireEvent.click(document.querySelector('[data-quotation-filter-expired]')!)
    expect(document.querySelectorAll('[data-quotation-preview]')).toHaveLength(1)
    fireEvent.change(screen.getByLabelText('حالة عرض السعر'), { target: { value: 'invoiced' } })
    expect(document.querySelectorAll('[data-quotation-preview]')).toHaveLength(1)
    fireEvent.change(screen.getByLabelText('حالة عرض السعر'), { target: { value: '' } })
    expect(screen.getAllByText(/مُقدَّم/).length).toBeGreaterThanOrEqual(2)
  })
  it('الخسارة عبر الحوار بسبب وملاحظة، ثم إعادة الفتح بسبب، ثم الفوز', () => {
    useRawDataStore.setState({ quotations: [baseQuote({ status: 'submitted' })] })
    mount()
    fireEvent.click(document.querySelector('[data-quotation-lost]')!)
    expect(document.querySelector('[data-quotation-lost-dialog]')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('سبب الخسارة'), { target: { value: 'competitor' } })
    fireEvent.change(screen.getByLabelText('ملاحظة الخسارة'), { target: { value: 'سعر أقل' } })
    fireEvent.click(document.querySelector('[data-quotation-lost-confirm]')!)
    expect(S().quotations[0]).toMatchObject({ status: 'lost', lostReason: 'competitor', lostNote: 'سعر أقل' })
    expect(document.querySelector('[data-quotation-lost-reason]')?.textContent).toContain('فاز منافس آخر')
    expect(document.querySelector('[data-quotation-reopen]')).toBeTruthy()
    fireEvent.click(document.querySelector('[data-quotation-reopen]')!)
    fireEvent.change(screen.getByLabelText('سبب إعادة الفتح'), { target: { value: 'ترسية مبدئية لصالحنا' } })
    fireEvent.click(document.querySelector('[data-quotation-reopen-confirm]')!)
    expect(S().quotations[0]?.status).toBe('submitted')
    expect(document.querySelector('[data-quotation-lost-reason]')).toBeNull()
    fireEvent.click(screen.getByTitle('فاز'))
    expect(S().quotations[0]?.status).toBe('won')
    expect(document.querySelector('[data-quotation-accept]')).toBeNull()
    expect(document.querySelector('[data-quotation-reopen]')).toBeTruthy()
  })
  it('قبول العميل من القائمة يعلن الفوز ويسجل القناة، ونسخ العرض ينشئ مسودة، والسجل يعرض الأحداث', () => {
    useRawDataStore.setState({ quotations: [baseQuote({ status: 'submitted', titleAr: 'أصلي' })] })
    mount()
    fireEvent.click(document.querySelector('[data-quotation-accept]')!)
    fireEvent.change(screen.getByLabelText('اسم قبل العرض'), { target: { value: 'م. خالد' } })
    fireEvent.change(screen.getByLabelText('قناة القبول'), { target: { value: 'whatsapp' } })
    fireEvent.click(document.querySelector('[data-quotation-accept-confirm]')!)
    expect(S().quotations[0]).toMatchObject({ status: 'won', acceptance: { by: 'م. خالد', channel: 'whatsapp' } })
    expect(screen.getByText(/قبول: واتساب/)).toBeTruthy()
    fireEvent.click(document.querySelector('[data-quotation-duplicate]')!)
    expect(S().quotations).toHaveLength(2)
    expect(S().quotations.at(-1)).toMatchObject({ status: 'draft', titleAr: 'أصلي — نسخة', copiedFromId: 7 })
    fireEvent.click(within(rowOf('QT-0007')).getByTitle('سجل العرض: التعديلات والحالات والإرسال والقبول'))
    expect(document.querySelector('[data-quotation-history-event="acceptance"]')).toBeTruthy()
    expect(document.querySelector('[data-quotation-history-dialog]')?.textContent).toContain('م. خالد')
    fireEvent.click(screen.getAllByLabelText('إغلاق النافذة').at(-1)!)
    fireEvent.click(within(rowOf('QT-0007')).getByTitle('إرسال PDF واتساب'))
    expect(S().quotations.find((q) => q.id === 7)?.events?.some((e) => e.kind === 'send' && e.channel === 'whatsapp')).toBe(true)
  })
  it('تقرير العروض يعرض نسبة الفوز والأقسام، والتصديران ينشئان ملفات', () => {
    const createObjectURL = vi.fn(() => 'blob:x')
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true })
    const clicks = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    useRawDataStore.setState({ quotations: [baseQuote({ status: 'won' }), baseQuote({ id: 8, quoteNumber: 'QT-0008', status: 'lost', lostReason: 'price', clientName: 'عميل ثانٍ', date: '2026-11-02' }), baseQuote({ id: 9, quoteNumber: 'QT-0009', status: 'submitted', date: '2026-11-03' })] })
    mount()
    fireEvent.click(document.querySelector('[data-quotation-report-toggle]')!)
    const report = document.querySelector('[data-quotation-report]')!
    expect(report.textContent).toContain('نسبة الفوز')
    expect(report.textContent).toContain('50٪')
    expect(report.textContent).toContain('أسباب الخسارة')
    expect(report.textContent).toContain('السعر أعلى من المنافسين')
    fireEvent.click(document.querySelector('[data-quotation-report-toggle]')!)
    expect(document.querySelector('[data-quotation-report]')).toBeNull()
    fireEvent.click(document.querySelector('[data-quotation-export-excel]')!)
    fireEvent.click(document.querySelector('[data-quotation-export-csv]')!)
    expect(createObjectURL).toHaveBeenCalledTimes(2)
    expect(clicks).toHaveBeenCalledTimes(2)
    const model = quotationReportModel({ quotes: S().quotations, fmt: (m) => String(m), today: todayLocalIso(), companyName: 'تَحَكَّم' })
    expect(model.indicators?.find((i) => i.label.startsWith('نسبة الفوز'))?.value).toBe('50٪')
    expect(model.sections.map((s) => s.title)).toEqual(['ملخص بالحالة', 'بالشهر (تاريخ العرض)', 'بالعميل', 'بالمندوب المسؤول', 'أسباب الخسارة', 'قائمة العروض'])
    const rows = quotationExportRows(S().quotations)
    expect(rows.rows).toHaveLength(3)
    expect(rows.headers).toContain('سبب الخسارة')
    const xml = quotationExcelXml({ companyName: 'تَحَكَّم', today: todayLocalIso(), summary: model.indicators ?? [], quotes: S().quotations })
    expect(xml).toContain('<Worksheet ss:Name="الملخص">')
    expect(xml).toContain('<Worksheet ss:Name="العروض">')
    expect(xml).toContain('<Worksheet ss:Name="البنود">')
    expect(quotationWinRate({ won: 1, lost: 1 })).toBe(50)
    expect(quotationWinRate({ won: 0, lost: 0 })).toBe(0)
  })
})

describe('المحرر: التاريخ والخصومات والمندوب والعملة والشروط والتعديل بسبب', () => {
  it('المحرر يحفظ التاريخ والخصوم والمندوب والعملة، والأسعار تُحوَّل للعملة الأساسية', () => {
    S().addEmployee(employee)
    mount()
    openEditor()
    fireEvent.change(screen.getByLabelText('تاريخ العرض'), { target: { value: '2026-11-20' } })
    fireEvent.change(screen.getByPlaceholderText('تشطيب فيلا — الدور الأول…'), { target: { value: 'تشطيب' } })
    pickCustomer(9901, 'النور')
    const desc = screen.getByPlaceholderText('حفر حتى منسوب التأسيس مع نقل المخلفات…')
    fireEvent.change(desc, { target: { value: 'أعمال الحفر' } })
    const row = desc.closest('tr')!
    const nums = within(row).getAllByRole('spinbutton') as HTMLInputElement[]
    fireEvent.change(nums[0]!, { target: { value: '10' } })
    fireEvent.change(nums[1]!, { target: { value: '100' } })
    fireEvent.change(screen.getByLabelText('خصم البند 1 ٪'), { target: { value: '10' } })
    fireEvent.change(screen.getByLabelText('خصم على العرض كله ٪'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('المندوب المسؤول'), { target: { value: String(S().employees[0]!.id) } })
    fireEvent.change(screen.getByLabelText('عملة العرض'), { target: { value: 'USD' } })
    fireEvent.change(screen.getByLabelText('سعر الصرف'), { target: { value: '3.75' } })
    post()
    const saved = S().quotations.at(-1)!
    expect(saved.quoteNumber).not.toBe('QT-0007')
    expect(saved.date).toBe('2026-11-20')
    expect(saved.discountPercent).toBe(5)
    expect(saved.lines[0]?.discountPercent).toBe(10)
    expect(saved.salesRepEmployeeId).toBe(S().employees[0]!.id)
    expect(saved.currency).toEqual({ code: 'USD', rate: 3.75 })
    // 100 USD × 3.75 = 375 ريال للوحدة؛ 10 وحدات − 10٪ − 5٪ = 3,206.25 ريال صافي
    expect(saved.lines[0]?.unitPriceMinor).toBe(37500)
    expect(quotationTotals(saved.lines, 5).netMinor).toBe(320625)
  })
  it('تعديل عرض مقدَّم يسأل السبب ثم يحفظ ويسجل الحدث', () => {
    useRawDataStore.setState({ quotations: [baseQuote({ status: 'submitted' })] })
    mount()
    fireEvent.click(screen.getByTitle('فتح العرض وتعديله'))
    fireEvent.change(screen.getByPlaceholderText('تشطيب فيلا — الدور الأول…'), { target: { value: 'تشطيب فيلا — نسخة معدلة' } })
    post()
    expect(document.querySelector('[data-quotation-edit-reason]')).toBeTruthy()
    expect(S().quotations[0]?.titleAr).toBe('تشطيب فيلا')
    fireEvent.change(screen.getByLabelText('سبب التعديل'), { target: { value: 'تعديل بطلب العميل' } })
    fireEvent.click(document.querySelector('[data-quotation-edit-reason-confirm]')!)
    expect(S().quotations[0]?.titleAr).toBe('تشطيب فيلا — نسخة معدلة')
    expect(S().quotations[0]?.events?.at(-1)).toMatchObject({ kind: 'edit', reason: 'تعديل بطلب العميل' })
  })
  it('قوالب الشروط: حفظ شروط العرض الحالية كقالب وحذفه، والإدراج بضغطة', () => {
    mount()
    openEditor()
    fireEvent.change(screen.getByLabelText('شروط العرض'), { target: { value: 'الدفع نقداً عند التسليم' } })
    fireEvent.change(screen.getByLabelText('اسم قالب الشروط'), { target: { value: 'نقدي' } })
    fireEvent.click(document.querySelector('[data-quotation-terms-save]')!)
    expect(useAppStore.getState().quotationTerms).toEqual([{ id: expect.any(String), nameAr: 'نقدي', text: 'الدفع نقداً عند التسليم' }])
    fireEvent.change(screen.getByLabelText('شروط العرض'), { target: { value: '' } })
    fireEvent.click(document.querySelector('[data-quotation-terms-apply]')!)
    expect((screen.getByLabelText('شروط العرض') as HTMLTextAreaElement).value).toBe('الدفع نقداً عند التسليم')
    fireEvent.click(document.querySelector('[data-quotation-terms-delete]')!)
    expect(useAppStore.getState().quotationTerms).toEqual([])
  })
  it('معاينة عرض محفوظ بخصم مستند وعملة أجنبية تعرض سطر الخصم وسعر الصرف', () => {
    useRawDataStore.setState({ quotations: [baseQuote({ status: 'submitted', discountPercent: 10, lines: [line({ unitPriceMinor: 37500 })], currency: { code: 'USD', rate: 3.75 } })] })
    mount()
    fireEvent.click(screen.getByTitle('معاينة عرض السعر'))
    const preview = usePrintPreview.getState().handle!
    const text = new DOMParser().parseFromString(preview.html, 'text/html').body.textContent ?? ''
    expect(text).toContain('خصم على العرض (10٪)')
    expect(text).toContain('سعر الصرف')
    expect(text).toContain('1 USD = 3.75')
    expect(text).toContain('1,000.00') // 375,000 ريال ÷ 3.75 = 1,000 دولار للبند
  })
})

describe('بنود من الكتالوج (الفجوة 8): إدراج صنف مربوط، والفاتورة تنقله لصنفه', () => {
  const cement = { nameAr: 'أسمنت مقاوم', sku: 'CEM-50', barcodes: ['6221001'], categoryId: 1, baseUnit: 'كيس', extraUnits: [], costMinor: 5000, stockQty: 0, priceMinor: 7500, minQty: 0, trackExpiry: false, trackSerial: false, warrantyMonths: 0, soldByWeight: false, variantColors: [], variantSizes: [], isActive: true }
  const addCement = () => { S().addItem(cement); return S().items.at(-1)!.id }
  it('البحث بالاسم/الكود/الباركود يعرض الصنف بسعره، والإدراج يملأ البند ويربطه بالصنف ويُحفظ مع العرض', () => {
    addCement()
    mount()
    openEditor()
    fireEvent.change(screen.getByPlaceholderText('تشطيب فيلا — الدور الأول…'), { target: { value: 'توريد أسمنت' } })
    pickCustomer(9901, 'النور')
    const catalog = screen.getByLabelText('إضافة بند من الكتالوج') as HTMLInputElement
    fireEvent.change(catalog, { target: { value: '6221001' } })
    const option = document.querySelector('[data-quotation-catalog-item]') as HTMLElement
    expect(option.textContent).toContain('أسمنت مقاوم')
    expect(option.textContent).toContain('كيس')
    expect(option.textContent).toContain('75.00')
    fireEvent.click(document.querySelector('[data-quotation-catalog-item]')!)
    expect(catalog.value).toBe('')
    expect(document.querySelector('[data-quotation-catalog-item]')).toBeNull()
    fireEvent.change(catalog, { target: { value: 'لا شيء' } })
    expect(document.querySelector('[data-quotation-catalog]')?.textContent).toContain('لا صنف مطابق')
    post()
    const saved = S().quotations.at(-1)!
    expect(saved.quoteNumber).not.toBe('QT-0007')
    expect(saved.lines).toHaveLength(1)
    expect(saved.lines[0]).toMatchObject({ itemId: S().items.find((i) => i.nameAr === 'أسمنت مقاوم')!.id, nameAr: 'أسمنت مقاوم', descriptionAr: 'أسمنت مقاوم', unitAr: 'كيس', unitPriceMinor: 7500, estCostMinor: 5000 })
    // الصنف المحذوف لا يُعلِّق البند: التعديل يسقط الربط ويبقى النص
    const cementId = saved.lines[0]!.itemId!
    useRawDataStore.setState({ items: S().items.filter((i) => i.id !== cementId) })
    const edited = S().updateQuotation(saved.id, { lines: saved.lines })
    expect(edited.lines[0]!.itemId).toBeUndefined()
    expect(edited.lines[0]!.nameAr).toBe('أسمنت مقاوم')
  })
  it('الفاتورة المعبأة من عرض فيه بند كتالوج تستخدم الصنف نفسه (تتبع المخزون) لا صنف خدمة حرّاً', () => {
    const cementId = addCement()
    const q = S().addQuotation({ kind: 'quotation', clientName: 'شركة النور', clientId: 9901, titleAr: 'توريد', validUntil: iso(30), notes: '', lines: [{ itemId: cementId, nameAr: 'أسمنت مقاوم', descriptionAr: 'أسمنت مقاوم', qty: 4, unitAr: 'كيس', unitPriceMinor: 7500, estCostMinor: 5000, vatPercent: 15 }] })
    expect(q.lines[0]?.itemId).toBe(cementId)
    S().setQuotationStatus(q.id, 'submitted')
    render(<MemoryRouter><AdvancedSalesInvoicePage /><ToastHost /></MemoryRouter>)
    fireEvent.click(document.querySelector('[data-fill-from-open]')!)
    fireEvent.click(document.querySelector(`[data-fill-source="qt-${q.id}"]`)!)
    fireEvent.click(screen.getByRole('button', { name: /حفظ مسودة/ }))
    const saved = useRawDataStore.getState().advancedInvoiceDrafts.at(-1)!
    const [first] = JSON.parse(saved.payload).lines as { itemId: number; qty: number; unitPriceMinor: number }[]
    expect(first).toMatchObject({ itemId: cementId, qty: 4, unitPriceMinor: 7500 })
    expect(S().items).toHaveLength(1)
  })
})

describe('فاتورة من عرض: الربط ومنع التكرار', () => {
  const mountInvoice = () => render(<MemoryRouter><AdvancedSalesInvoicePage /><ToastHost /></MemoryRouter>)
  it('التعبئة من عرض تربط الفاتورة به وتنقل خصم المستند، وتُخفى العروض المُفوْتَرة من القائمة', async () => {
    useRawDataStore.setState({ quotations: [baseQuote({ status: 'submitted', discountPercent: 10 }), baseQuote({ id: 8, quoteNumber: 'QT-0008', date: '2026-11-02' })], sales: [{ id: 1, invoiceNumber: 'S-0001', sourceQuotationId: 8 } as never] })
    mountInvoice()
    fireEvent.click(document.querySelector('[data-fill-from-open]')!)
    expect(document.querySelector('[data-fill-source="qt-7"]')).toBeTruthy()
    expect(document.querySelector('[data-fill-source="qt-8"]')).toBeNull()
    fireEvent.click(document.querySelector('[data-fill-source="qt-7"]')!)
    expect(document.querySelector('[data-sale-source-quotation="7"]')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /حفظ مسودة/ })) })
    await waitFor(() => expect(useRawDataStore.getState().advancedInvoiceDrafts.length).toBeGreaterThan(0))
    const saved = useRawDataStore.getState().advancedInvoiceDrafts.at(-1)!
    expect(JSON.parse(saved.payload)).toMatchObject({ sourceQuotationId: 7 })
    fireEvent.click(screen.getByLabelText('فك الربط بعرض السعر'))
    expect(document.querySelector('[data-sale-source-quotation]')).toBeNull()
  })
})
