/**
 * البند 7 — الأرصدة الافتتاحية وتسوية حساب الضريبة (الفجوة 5 في «مراجعة المشاريع وضريبة السعودية»).
 * يثبت بالمتجر الحقيقي (لا بمصفوفة وهمية) أن:
 *  ① رصيد افتتاحي على 2102 (ضريبة مستحقة من نظام سابق) يُقبل — التزام حقيقي يُثبت كرصيد وارد
 *     (اكتمال المركز المالي الافتتاحي — IAS 1 / IFRS for SMEs §34) — ولا يُصنَّف مخرجات ولا مدخلات؛
 *  ② تقرير الضريبة يعرض **تسوية الحساب**: رصيد أول الفترة + صافي الإقرار − السداد + التعديلات الافتتاحية
 *     داخل الفترة = رصيد 2102 الدفتري آخر الفترة (بميزان المراجعة التفصيلي) — في كل فترة؛
 *  ③ ثوابت البند 5 لا تتغير: البنود الخمسة و`remaining` كما كانت، والقيد الافتتاحي لا يدخل `rows`؛
 *  ④ القيود المستقبلية (بعد `to`) لا تدخل الرصيد الوارد؛ والعاكس لافتتاحي يُتبع لأصله؛
 *  ⑤ الشاشة تعرض لوحة التسوية بصفوفها الخمسة فقط عند وجود وضع وارد أو تعديل افتتاحي.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { JournalEntry } from '../src/core/ledger.ts'
import { useRawDataStore, EMPTY_EXTENDED } from '../src/data/repo.ts'
import { draftFromCategory } from '../src/core/items.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { trialBalanceDetail, vatReport } from '../src/core/financialReports.ts'
import { FinancialReportsTab } from '../src/ui/pages/FinancialReportsTab.tsx'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const P = { from: '2026-01-01', to: '2026-12-31' }
const ALL = { from: '2000-01-01', to: '2999-12-31' }
/** رصيد 2102 الختامي (دائن − مدين) بميزان المراجعة التفصيلي — المرجع الدفتري للتسوية. */
const ledgerVat = (period = ALL, journal: readonly JournalEntry[] = S().journal) => { const r = trialBalanceDetail(journal, period).rows.find((x) => x.code === '2102'); return r ? r.closingCreditMinor - r.closingDebitMinor : 0 }

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 15, 12))
  const setup = { ...app.setup, completed: true, countryCode: 'SA', activityId: 'grocery' as const, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false, vatPercent: 15, taxRegistrationStatus: 'registered' as const }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({ ...original, currentUserId: null, activeBranchId: null, branches: [], employees: [], projects: [], custodyFiles: [], custodyTxs: [], employeeAdvances: [], projectCosts: [], journal: [], sales: [], items: [], purchases: [], suppliers: [], customers: [], carPurchaseInvoices: [], cars: [], vouchers: [], openingBalances: {}, openingItems: {}, openingDeclaredCapitalMinor: null, treasuries: [{ code: '1101', nameAr: 'خزينة', kind: 'cash', isDefault: true }], shifts: [] } as never)
  S().addSupplier({ ...EMPTY_EXTENDED, nameAr: 'مورد', phone: '', notes: '', taxNumber: '310123456700003' })
  S().addItem({ ...draftFromCategory(undefined, 'STOCK'), nameAr: 'صنف', sku: 'VAT-OPEN-1', costMinor: 100, stockQty: 5, priceMinor: 200 })
})

afterEach(() => { cleanup(); vi.useRealTimers() })

describe('البند 7 — الرصيد الافتتاحي للضريبة واردٌ لا إقرار، وتقرير الضريبة يطابق الدفتر', () => {
  it('① يقبل الرصيد الافتتاحي على 2102 (3101 / 2102) ولا يصنّفه مخرجات ولا مدخلات', () => {
    S().setOpeningBalance({ kind: 'account', refId: '2102', amountMinor: 100_000, label: 'ضريبة مستحقة من النظام السابق', effectiveDate: '2025-12-31' })
    const entry = S().journal.at(-1)!
    expect(entry.sourceType).toBe('opening')
    expect(entry.lines.map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['3101', 100_000, 0], ['2102', 0, 100_000]])
    const r = vatReport(S().journal, P)
    expect(r.outputVatMinor).toBe(0); expect(r.inputVatMinor).toBe(0); expect(r.netDueMinor).toBe(0); expect(r.remainingMinor).toBe(0)
    expect(r.rows).toEqual([])
  })

  it('② تسوية الحساب: رصيد أول الفترة 100000 والإغلاق = رصيد 2102 الدفتري (كان «المتبقي 0» والحساب دائن)', () => {
    S().setOpeningBalance({ kind: 'account', refId: '2102', amountMinor: 100_000, label: 'ضريبة مستحقة من النظام السابق', effectiveDate: '2025-12-31' })
    const r = vatReport(S().journal, P)
    expect(r.openingBalanceMinor).toBe(100_000)
    expect(r.openingAdjustmentsMinor).toBe(0)
    expect(r.closingBalanceMinor).toBe(100_000)
    expect(r.closingBalanceMinor).toBe(ledgerVat(P))
    // الفترة التي يقع فيها الافتتاحي نفسها: الوارد «تعديل داخل الفترة» لا رصيد أولها — والحدود كميزان المراجعة
    const y25 = vatReport(S().journal, { from: '2025-01-01', to: '2025-12-31' })
    expect(y25).toMatchObject({ openingBalanceMinor: 0, openingAdjustmentsMinor: 100_000, closingBalanceMinor: 100_000 })
    expect(y25.closingBalanceMinor).toBe(ledgerVat({ from: '2025-01-01', to: '2025-12-31' }))
  })

  it('② مع حركة الفترة وسدادها وتعديل افتتاحي: الإغلاق يطابق الدفتر في كل فترة، وremaining كما كان', () => {
    S().setOpeningBalance({ kind: 'account', refId: '2102', amountMinor: 100_000, label: 'ضريبة مستحقة', effectiveDate: '2025-12-31' })
    S().postSale({ lines: [{ itemId: S().items[0].id, nameAr: 'صنف', qty: 1, unitPriceMinor: 200, unitCostMinor: 100, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', treasury: '1101', paidMinor: 230, invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false })
    S().postVoucher({ kind: 'payment', treasury: '1101', counterAccountCode: '2102', amountMinor: 60_000, description: 'سداد إقرار' })
    // تعديل الرصيد الافتتاحي بعد أول إثبات يُرحّل الفرق فقط بتاريخ اليوم (2026-11-15) — داخل الفترة
    S().setOpeningBalance({ kind: 'account', refId: '2102', amountMinor: 120_000, label: 'ضريبة مستحقة', effectiveDate: '2025-12-31' })
    const r = vatReport(S().journal, P)
    expect(r).toMatchObject({ openingBalanceMinor: 100_000, openingAdjustmentsMinor: 20_000, outputVatMinor: 30, inputVatMinor: 0, netDueMinor: 30, settledMinor: 60_000, remainingMinor: 30 - 60_000 })
    expect(r.closingBalanceMinor).toBe(100_000 + 20_000 + 30 - 60_000)
    for (const period of [P, ALL, { from: '2025-01-01', to: '2025-12-31' }, { from: '2026-11-01', to: '2026-11-30' }, { from: '2027-01-01', to: '2027-12-31' }, { from: '2025-11-01', to: '2025-11-30' }]) {
      expect(vatReport(S().journal, period).closingBalanceMinor, JSON.stringify(period)).toBe(ledgerVat(period))
    }
    // الافتتاحي وعاكس تعديله لا يدخلان التفصيل ولا البنود
    expect(r.rows.every((x) => x.sourceType !== 'opening')).toBe(true)
    // (قيود 2102 فقط: addItem برصيد يرحّل هو أيضاً قيد 1103 افتتاحياً لا يمس الضريبة)
    expect(S().journal.filter((e) => e.sourceType === 'opening' && e.lines.some((l) => l.accountCode === '2102'))).toHaveLength(2)
  })

  it('④ القيد الافتتاحي المستقبلي (بعد نهاية الفترة) لا يدخل الرصيد الوارد ولا التسوية', () => {
    S().setOpeningBalance({ kind: 'account', refId: '2102', amountMinor: 50_000, label: 'ضريبة واردة', effectiveDate: '2025-12-31' })
    const base = S().journal.at(-1)!
    const future: JournalEntry = { ...base, id: 999_001, entryNumber: 999_001, date: '2027-06-01', description: 'افتتاحي مستقبلي', sourceType: 'opening', lines: [{ accountCode: '3101', debit: 70_000, credit: 0 }, { accountCode: '2102', debit: 0, credit: 70_000 }] }
    const journal = [...S().journal, future]
    expect(vatReport(journal, P)).toMatchObject({ openingBalanceMinor: 50_000, openingAdjustmentsMinor: 0, closingBalanceMinor: 50_000 })
    expect(vatReport(journal, P)).toEqual(vatReport(S().journal, P))
  })

  it('④ عاكس قيد افتتاحي يُتبع لأصله: يعدّل الوضع الوارد ولا يظهر بنداً مستقلاً', () => {
    S().setOpeningBalance({ kind: 'account', refId: '2102', amountMinor: 100_000, label: 'ضريبة مستحقة', effectiveDate: '2025-12-31' })
    const origin = S().journal.at(-1)!
    const reversal: JournalEntry = { ...origin, id: 999_002, entryNumber: 999_002, date: '2026-02-01', description: 'عكس افتتاحي', sourceType: 'reversal', reversesEntryId: origin.id, lines: [{ accountCode: '2102', debit: 40_000, credit: 0 }, { accountCode: '3101', debit: 0, credit: 40_000 }] }
    const journal = [...S().journal, reversal]
    const r = vatReport(journal, P)
    expect(r).toMatchObject({ openingBalanceMinor: 100_000, openingAdjustmentsMinor: -40_000, outputVatMinor: 0, inputVatMinor: 0, settledMinor: 0, closingBalanceMinor: 60_000 })
    expect(r.closingBalanceMinor).toBe(ledgerVat(P, journal))
  })

  it('③ بلا أرصدة افتتاحية ضريبية: التسوية صفرية والإغلاق = remaining = رصيد الدفتر (ثوابت البند 5 كما كانت)', () => {
    S().postSale({ lines: [{ itemId: S().items[0].id, nameAr: 'صنف', qty: 1, unitPriceMinor: 200, unitCostMinor: 100, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', treasury: '1101', paidMinor: 230, invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false })
    S().postVoucher({ kind: 'payment', treasury: '1101', counterAccountCode: '2102', amountMinor: 10_000, description: 'سداد' })
    const r = vatReport(S().journal, P)
    expect(r.openingBalanceMinor).toBe(0); expect(r.openingAdjustmentsMinor).toBe(0)
    expect(r.closingBalanceMinor).toBe(r.remainingMinor)
    expect(r.closingBalanceMinor).toBe(30 - 10_000)
  })

  it('⑤ الشاشة: لوحة «تسوية حساب الضريبة» بخمسة صفوف تُطابق الدفتر، ولا تظهر بلا وضع وارد', () => {
    S().setOpeningBalance({ kind: 'account', refId: '2102', amountMinor: 100_000, label: 'ضريبة مستحقة من النظام السابق', effectiveDate: '2025-12-31' })
    S().postSale({ lines: [{ itemId: S().items[0].id, nameAr: 'صنف', qty: 1, unitPriceMinor: 200, unitCostMinor: 100, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', treasury: '1101', paidMinor: 230, invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false })
    const cur = { code: 'SAR', symbol: 'ر.س', name: 'ريال', decimals: 2 as const }
    const { unmount } = render(<FinancialReportsTab period={P} cur={cur} companyName="شركة" />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'vat' } })
    const panel = screen.getByTestId('vat-reconciliation')
    const rows = within(panel).getAllByTestId(/vat-reconciliation-row/)
    expect(rows.map((el) => el.getAttribute('data-testid'))).toEqual(['vat-reconciliation-row-openingBalanceMinor', 'vat-reconciliation-row-netDueMinor', 'vat-reconciliation-row-settledMinor', 'vat-reconciliation-row-openingAdjustmentsMinor', 'vat-reconciliation-row-closingBalanceMinor'])
    expect(within(rows[0]).getByText(/رصيد حساب الضريبة أول الفترة/)).toBeTruthy()
    expect(within(rows[4]).getByText(/رصيد حساب الضريبة 2102 آخر الفترة — يطابق الدفتر/)).toBeTruthy()
    expect(within(rows[4]).getByText(/مستحق للدولة/)).toBeTruthy()
    // المبلغ الختامي المعروض = الإغلاق المحسوب = الدفتر (100,000 + 30)
    expect(within(rows[4]).getByText('1,000.30')).toBeTruthy()
    expect(vatReport(S().journal, P).closingBalanceMinor).toBe(ledgerVat(P))
    unmount()

    // بلا وضع وارد: لا لوحة (لا تُقلق منشأة بلا أرصدة افتتاحية ضريبية)
    useRawDataStore.setState({ ...original, journal: [], openingBalances: {}, sales: [], vouchers: [], items: [], suppliers: [] } as never)
    S().addItem({ ...draftFromCategory(undefined, 'STOCK'), nameAr: 'خدمة', sku: 'VAT-OPEN-2', costMinor: 0, stockQty: 0, priceMinor: 100, isService: true })
    S().postSale({ lines: [{ itemId: S().items[0].id, nameAr: 'خدمة', qty: 1, unitPriceMinor: 100, unitCostMinor: 100, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', treasury: '1101', paidMinor: 115, invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false })
    render(<FinancialReportsTab period={P} cur={cur} companyName="شركة" />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'vat' } })
    expect(screen.queryByTestId('vat-reconciliation')).toBeNull()
    expect(screen.getByText(/ضريبة المخرجات/)).toBeTruthy()
  })
})
