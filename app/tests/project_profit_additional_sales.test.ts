/**
 * البند 2 — بطاقة ربح المشروع مع الفواتير البيع الإضافية (الفجوة 4 في «مراجعة المشاريع وضريبة السعودية»).
 * كانت أي فاتورة إضافية مربوطة بالمشروع تحجب الربح كلياً؛ الآن تُدرج **من الدفتر** بعد مطابقة كل مستند بقیده،
 * ويبقى الحجب لما لا يطابق (لا رقم ناقص). يثبت بالمستند الحقيقي: الإيراد (4101) والتكلفة (5101) والمرتجع
 * (4102/5101)، والمصروف الداخلي للفاتورة (5xxx) تكلفة، و2102 لا يدخل، وفواتير التوثيق والمشاريع الأخرى لا تدخل.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
vi.mock('../src/data/invoiceCommitLock.ts', () => ({ withInvoiceCommitLock: async (_refresh: unknown, commit: () => unknown) => commit() }))
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { draftFromCategory } from '../src/core/items.ts'
import { projectAdditionalSales } from '../src/core/projectAdditionalSales.ts'
import { projectProfit, projectReportCard } from '../src/core/contracting.ts'
import { FinancialDataReviewError } from '../src/core/financialDataReview.ts'
import { ProjectsPage } from '../src/ui/pages/ContractingPages.tsx'

const data = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const isReview = (e: unknown): e is FinancialDataReviewError => e instanceof FinancialDataReviewError

beforeEach(() => {
  const setup = { ...app.setup, completed: true, countryCode: 'SA', allowNegativeTreasury: true, allowNegativeStock: true, activityId: 'contracting' as const, modules: ['contracting'] as never[], vatPercent: 15, taxInclusive: false, requireOpenShiftForSales: false }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({ ...data, currentUserId: null, loggedOut: false, activeBranchId: null, branches: [], customers: [], suppliers: [], projects: [], items: [], projectExtracts: [], projectCosts: [], journal: [], sales: [], saleReturns: [], purchases: [], purchaseReturns: [], custodyFiles: [], custodyTxs: [], payrollSlips: [], treasuries: [{ code: '1101', nameAr: 'خزينة', kind: 'cash', isDefault: true }], shifts: [] } as never)
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل', phone: '', notes: '', creditLimitMinor: 0 })
  S().addItem({ ...draftFromCategory(undefined, 'HOLD'), nameAr: 'خدمة', costMinor: 0, priceMinor: 1000, stockQty: 0, isService: true })
  S().addItem({ ...draftFromCategory(undefined, 'STOCK'), nameAr: 'بضاعة', costMinor: 400, priceMinor: 1000, stockQty: 10 })
  S().addProject({ nameAr: 'مشروع', clientName: 'عميل', clientId: S().customers[0].id, contractValueMinor: 100000, retentionPercent: 0, startDate: '2025-01-01', notes: '' })
})
afterEach(() => { cleanup(); useRawDataStore.setState(data); useAppStore.setState(app) })

const item = (name: string) => S().items.find((i) => i.nameAr === name)!
const line = (name: string, qty = 1, price = 1000) => ({ itemId: item(name).id, nameAr: name, qty, unitPriceMinor: price, unitCostMinor: item(name).costMinor, discountPercent: 0, soldByWeight: false })
const extraSale = (patch: Record<string, unknown> = {}) => S().postSale({ projectId: S().projects[0].id, projectBilling: 'extra', customerId: S().customers[0].id, payment: 'credit', invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false, lines: [line('بضاعة', 2)], ...patch } as never)
const journalMap = () => new Map(S().journal.map((e) => [e.id, e]))

describe('projectAdditionalSales — مطابقة الفاتورة الإضافية ومرتجعاتها بالدفتر', () => {
  it('① إيراد الفاتورة (4101 = الأساس الضريبي) وتكلفتها (5101 = تكلفة المبيعات)؛ 2102 وذمة العميل لا تدخل', () => {
    const sale = extraSale() // بضاعتان × 1000 + 15٪ ⇒ أساس 2000 · تكلفة 800
    expect(sale.totals.taxBaseMinor).toBe(2000); expect(sale.totals.cogsMinor).toBe(800)
    const r = projectAdditionalSales(S().projects[0].id, S().sales, S().saleReturns, journalMap())
    expect(r).toMatchObject({ salesCount: 1, returnsCount: 0, revenueMinor: 2000, costMinor: 800 })
    expect(r.bySale[0]).toMatchObject({ saleId: sale.id, invoiceNumber: sale.invoiceNumber, revenueMinor: 2000, costMinor: 800, returnsCount: 0 })
  })

  it('② المصروف الداخلي على الفاتورة تكلفةٌ للمشروع (5xxx) وضريبته (2102) لا تدخل', () => {
    extraSale({ internalExpenses: [{ id: 'n', label: 'نقل', amountMinor: 100, accountCode: '5108', settlement: 'paid_now', taxTreatment: 'exclusive', taxPercent: 15, affectsProfit: true, landedCostAllocation: 'none' }] })
    const r = projectAdditionalSales(S().projects[0].id, S().sales, S().saleReturns, journalMap())
    expect(r.revenueMinor).toBe(2000)
    expect(r.costMinor).toBe(900) // 800 تكلفة مبيعات + 100 نقل؛ 15 ضريبة المدخلات لا تدخل
  })

  it('③ مرتجع سليم يخصم من الإيراد والتكلفة بقيم الفاتورة الأصلية؛ وتكلفة التالف تبقى على المشروع (5111)', () => {
    const sale = extraSale()
    S().postSaleReturn({ saleId: sale.id, lineSpecs: [{ lineIndex: 0, qty: 1, condition: 'resellable' }], refund: 'cash', reason: 'رد', treasury: '1101' } as never)
    let r = projectAdditionalSales(S().projects[0].id, S().sales, S().saleReturns, journalMap())
    expect(r).toMatchObject({ returnsCount: 1, revenueMinor: 1000, costMinor: 400 })
    // تالف: 5101 دائن (عكس تكلفة المبيعات) و5111 مدين (هالك) ⇒ تكلفة الوحدة التالفة تبقى على المشروع (خسارة تالف)
    S().postSaleReturn({ saleId: sale.id, lineSpecs: [{ lineIndex: 0, qty: 1, condition: 'damaged' }], refund: 'cash', reason: 'تالف', treasury: '1101' } as never)
    r = projectAdditionalSales(S().projects[0].id, S().sales, S().saleReturns, journalMap())
    const damagedEntry = S().journal.find((e) => e.id === S().saleReturns[1].journalEntryId)!
    expect(damagedEntry.lines.find((l) => l.accountCode === '5111')?.debit).toBe(400)
    // 800 بيع − 400 عائد للمخزون − 400 عُكست تكلفته + 400 حُمّلت هالكاً = 400
    expect(r).toMatchObject({ returnsCount: 2, revenueMinor: 0, costMinor: 400 })
  })

  it('④ فواتير التوثيق وفواتير المشاريع الأخرى لا تدخل', () => {
    extraSale()
    const otherProject = S().addProject({ nameAr: 'مشروع آخر', clientName: 'عميل', clientId: S().customers[0].id, contractValueMinor: 50000, retentionPercent: 0, startDate: '2025-01-01', notes: '' })
    S().postSale({ projectId: otherProject.id, projectBilling: 'extra', customerId: S().customers[0].id, payment: 'credit', invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false, lines: [line('بضاعة', 1)] } as never)
    const docLike = { ...S().sales[0], id: 999, invoiceNumber: 'S-0999', projectBilling: 'documentation' as const, journalEntryId: null, totals: { taxBaseMinor: 5000, cogsMinor: 0 } }
    const r = projectAdditionalSales(S().projects[0].id, [...S().sales, docLike as never], S().saleReturns, journalMap())
    expect(r).toMatchObject({ salesCount: 1, revenueMinor: 2000, costMinor: 800 })
    expect(projectAdditionalSales(otherProject.id, S().sales, S().saleReturns, journalMap())).toMatchObject({ salesCount: 1, revenueMinor: 1000, costMinor: 400 })
  })

  it('⑤ ما لا يطابق قيده يُحجب برسالة محددة: بلا قيد · قيد معكوس · قيد لمستند آخر · رقم مختلف · مرتجع مختلف', () => {
    const sale = extraSale()
    const base = { ...S().sales[0] }
    const cases: [string, unknown, string, RegExp][] = [
      ['بلا قيد', { ...base, journalEntryId: null }, 'journalEntryId', /فاتورة S-0001 بلا قيد في الدفتر/],
      ['قيد معكوس', { ...base }, 'reversedByEntryId', /قيدها معكوس بالقيد/],
      ['قيد مستند آخر', { ...base, journalEntryId: S().journal.find((e) => e.sourceType !== 'sale')?.id ?? S().journal[0].id, id: base.id + 1000 }, 'sourceId', /تشير إلى قيد/],
      ['رقم مختلف', { ...base, totals: { ...base.totals, taxBaseMinor: base.totals.taxBaseMinor + 1 } }, 'totals', /مبيعات 4101 بالدفتر 2000 ولا تطابق مستند الفاتورة 2001/],
      ['تكلفة مختلفة', { ...base, totals: { ...base.totals, cogsMinor: base.totals.cogsMinor + 1 } }, 'totals', /تكلفة المبيعات 5101 بالدفتر 800 ولا تطابق مستند الفاتورة 801/],
    ]
    for (const [name, saleLike, , re] of cases) {
      const journal = journalMap()
      if (name === 'قيد معكوس') journal.set(sale.journalEntryId, { ...journal.get(sale.journalEntryId)!, reversedByEntryId: 424242 } as never)
      let err: unknown
      try { projectAdditionalSales(S().projects[0].id, [saleLike as never], S().saleReturns, journal) } catch (e) { err = e }
      expect(isReview(err), name).toBe(true)
      expect(String((err as Error).message), name).toMatch(re)
    }
    S().postSaleReturn({ saleId: sale.id, lineSpecs: [{ lineIndex: 0, qty: 1, condition: 'resellable' }], refund: 'cash', reason: 'رد', treasury: '1101' } as never)
    const ret = S().saleReturns[0]
    let err: unknown
    try { projectAdditionalSales(S().projects[0].id, S().sales, [{ ...ret, totals: { ...ret.totals, cogsMinor: ret.totals.cogsMinor + 1 } } as never], journalMap()) } catch (e) { err = e }
    expect(isReview(err)).toBe(true)
    expect(String((err as Error).message)).toMatch(/مرتجع R-0001 للفاتورة S-0001: تكلفة المبيعات 5101 بالدفتر 400 ولا تطابق مستند المرتجع 401/)
  })

  it('⑥ قاعدة الربح: الربح = المستخلصات + إيراد الإضافيات − التكاليف − تكلفة الإضافيات؛ الهامش من إجمالي الإيراد والإنجاز من المستخلصات فقط', () => {
    const project = { contractValueMinor: 100000 }
    expect(projectProfit(project, [{ grossMinor: 40000, retentionMinor: 0 }], [{ kind: 'materials', amountMinor: 25000 }], 0, { revenueMinor: 10000, costMinor: 6000, salesCount: 1, returnsCount: 1 })).toMatchObject({
      extractedMinor: 40000, additionalRevenueMinor: 10000, additionalCostMinor: 6000, additionalSalesCount: 1, additionalReturnsCount: 1, costsMinor: 25000, profitMinor: 19000, marginPercent: 38, progressPercent: 40,
    })
    const withoutAdditional = projectProfit(project, [{ grossMinor: 40000, retentionMinor: 0 }], [{ kind: 'materials', amountMinor: 25000 }], 0)
    expect(withoutAdditional).toMatchObject({ additionalRevenueMinor: 0, additionalCostMinor: 0, additionalSalesCount: 0, profitMinor: 15000, marginPercent: 37.5, progressPercent: 40 })
    // بطاقة التقرير (أربع وسائط كما كانت) تبقى تعمل وتحمل أصفار الإضافيات
    expect(projectReportCard(project, [], [], 0, [], [])).toMatchObject({ additionalRevenueMinor: 0, additionalSalesCount: 0, profitMinor: 0 })
  })
})

describe('getProjectProfit — البطاقة بالمستندات الحقيقية', () => {
  it('⑦ مستخلص + فاتورة إضافية + مرتجع: البطاقة كاملة ومطابقة للدفتر، وWIP يأخذ billed/costs من الربح نفسه', () => {
    S().addProjectExtract({ projectId: S().projects[0].id, grossMinor: 10000, vatPercent: 15, payment: 'credit', description: 'أعمال' })
    S().addProjectCost({ projectId: S().projects[0].id, kind: 'materials', amountMinor: 4000, payment: 'cash', description: 'مواد' })
    const sale = extraSale()
    S().postSaleReturn({ saleId: sale.id, lineSpecs: [{ lineIndex: 0, qty: 1, condition: 'resellable' }], refund: 'cash', reason: 'رد', treasury: '1101' } as never)
    const profit = S().getProjectProfit(S().projects[0].id)
    expect(profit).toMatchObject({ extractedMinor: 10000, additionalRevenueMinor: 1000, additionalCostMinor: 400, additionalSalesCount: 1, additionalReturnsCount: 1, costsMinor: 4000, profitMinor: 6600, marginPercent: 60 })
    // مطابقة الدفتر: إيراد الفاتورة ومرتجعها كما في قيديهما
    const saleEntry = S().journal.find((e) => e.id === sale.journalEntryId)!, retEntry = S().journal.find((e) => e.id === S().saleReturns[0].journalEntryId)!
    const v = (e: typeof saleEntry, code: string) => e.lines.filter((l) => l.accountCode === code).reduce((a, l) => a + l.credit - l.debit, 0)
    expect(v(saleEntry, '4101') + v(retEntry, '4102')).toBe(profit.additionalRevenueMinor)
    expect(-(v(saleEntry, '5101') + v(retEntry, '5101'))).toBe(profit.additionalCostMinor)
    const wip = S().getProjectWip(S().projects[0].id)
    expect(wip.billedMinor).toBe(11000)
    expect(wip.costsMinor).toBe(4400)
  })

  it('⑧ تعديل الفاتورة الإضافية (عكس + قيد جديد): البطاقة تقرأ القيد الساري لا المعكوس', () => {
    const sale = extraSale()
    const originalEntry = S().journal.find((e) => e.id === sale.journalEntryId)!
    const liveEntry = { ...originalEntry, id: 777, entryNumber: 777, sourceId: sale.id, lines: originalEntry.lines.map((l) => ({ ...l })) }
    const reversal = { ...originalEntry, id: 776, entryNumber: 776, sourceType: 'reversal' as const, reversesEntryId: originalEntry.id, reversedByEntryId: null, lines: originalEntry.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })) }
    const editedSale = { ...sale, journalEntryId: 777 }
    useRawDataStore.setState({ ...S(), journal: [...S().journal.filter((e) => e.id !== originalEntry.id), { ...originalEntry, reversedByEntryId: 776 } as never, reversal, liveEntry] as never, sales: [editedSale] as never } as never)
    expect(S().getProjectProfit(S().projects[0].id)).toMatchObject({ additionalRevenueMinor: 2000, additionalCostMinor: 800, additionalSalesCount: 1 })
  })
  it('⑨ واجهة صفحة المشاريع: فاتورة إضافية مطابقة لقيدها لا تُخفي البطاقة وتظهر فيها بنداً مستقلاً؛ وغير المطابقة تُظهر رسالة المراجعة', async () => {
    extraSale()
    render(createElement(MemoryRouter, null, createElement(ProjectsPage)))
    fireEvent.click(document.querySelector('button[title="التفاصيل والقيود"]')!)
    await waitFor(() => expect(document.querySelector('[data-project-additional-sales]')?.textContent).toContain('1 فاتورة بيع إضافية'))
    const summary = document.querySelector('[data-project-additional-sales]')!.textContent!
    expect(summary).toContain('إيراد'); expect(summary).toContain('تكلفة')
    expect(document.querySelector('[role="alert"]')).toBeNull()
    // فقدان القيد ⇒ لا رقم مخمَّن: تظهر رسالة المراجعة وتختفي البطاقة
    useRawDataStore.setState({ ...S(), sales: S().sales.map((x) => ({ ...x, journalEntryId: null })) } as never)
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain('يلزم مراجعة'))
    expect(document.querySelector('[data-project-additional-sales]')).toBeNull()
  })
})
