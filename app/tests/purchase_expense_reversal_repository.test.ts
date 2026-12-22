/**
 * تسويات مصروفات الشراء — اختبارات مستودع: كل مصروف وحده، عكس الاستحقاق كلياً
 * وجزئياً، الاسترداد النقدي بتاريخ اليوم، تخفيض دين المورد، ضريبة المدخلات،
 * المصروف المحمّل على المخزون وما بيع منه، فاتورة المشروع 5110، مركز المركبة،
 * مركز التكلفة، الحالات المختلطة، الرفض للعهدة/العملة/المصروف اللاحق المحمّل،
 * الحارس عند العبث بالأدلة، التوافق مع المسار القديم، والسنة المقفلة.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { assertPurchaseExpenseReversalsSafe, resolvePurchaseExpenseEvidence } from '../src/core/purchaseExpenseReversal.ts'
import { assertJournalIntegrity } from '../src/core/ledgerGuard.ts'
import { assertJournalSnapshotSafe } from '../src/core/ledgerSnapshotGuard.ts'
import { mergeConcurrentSnapshots, newJournalEntries } from '../src/data/persistentStorage.ts'
import { vatReport } from '../src/core/financialReports.ts'
import { fullCoa, DEFAULT_TREASURIES } from '../src/core/treasury.ts'
import { STANDARD_COA } from '../src/core/ledger.ts'

const original = useDataStore.getState(), originalApp = useAppStore.getState()
const item = { id: 901, nameAr: 'صنف اختبار', sku: 'PER-901', barcodes: [], categoryId: 1, baseUnit: 'قطعة', extraUnits: [], costMinor: 0, stockQty: 0, priceMinor: 20000, minQty: 0, trackExpiry: false, trackSerial: false, warrantyMonths: 0, soldByWeight: false, variantColors: [], variantSizes: [], isActive: true, isService: false }
const supplier = { id: 801, nameAr: 'مورد اختبار', phone: '', notes: '', openingBalanceMinor: 0 }
const today = new Date().toISOString().slice(0, 10)
const reversalArgs = { purchaseId: 0, expenseIndex: 0, mode: 'cancel_payable' as const, evidenceReference: 'إشعار دائن 77', reason: 'ألغت الجهة الخدمة', confirmed: true }

function seed(patch: Record<string, unknown> = {}) {
  useDataStore.setState({
    ...original, currentUserId: null, loggedOut: false, activeBranchId: null, branches: [],
    items: [{ ...item }] as never, suppliers: [supplier] as never, customers: [] as never, purchases: [], purchaseReturns: [], purchaseExpensePayables: [], purchaseExpenseReversals: [], vehicleCostEntries: [], projectCosts: [], projects: [], vehicles: [], vouchers: [], sales: [], batches: [], serials: [], journal: [],
    warehouses: [{ id: 1, nameAr: 'الرئيسي', code: 'MAIN', isMain: true }] as never,
    treasuries: [{ code: '1101', nameAr: 'الخزينة', kind: 'cash', openingBalanceMinor: 5_000_000, isDefault: true }, { code: '1102', nameAr: 'البنك', kind: 'bank', openingBalanceMinor: 5_000_000 }] as never,
    ...patch,
  })
}
beforeEach(() => {
  localStorage.setItem('shopsys-app', JSON.stringify({ state: { setup: { allowNegativeTreasury: true, requireOpenShiftForSales: false } } }))
  const setup = { ...originalApp.setup, allowNegativeTreasury: true, requireOpenShiftForSales: false, countryCode: 'SA', activityId: 'grocery' as const, vatPercent: 15, taxRegistrationStatus: 'registered' as const }
  useAppStore.setState({ ...originalApp, fiscalYears: [], setup, companySetup: setup })
  seed()
})
afterEach(() => { useDataStore.setState(original); useAppStore.setState(originalApp) })

const S = () => useDataStore.getState()
const post = (expenses: unknown[], lines = [{ itemId: 901, qty: 1, unitPriceMinor: 10000, warehouseId: 1 }], extra: Record<string, unknown> = {}) => S().postPurchase({
  supplierId: 801, date: today, lines, expenses: expenses as never, paidMinor: 0, treasury: '1101', warehouseId: 1, inputVatMinor: 0, purchaseExpenseTaxRecoverable: true, notes: '', ...extra,
} as never)
const entryOf = (id: number | null) => S().journal.find(row => row.id === id)!
const balanced = (id: number) => entryOf(id).lines.reduce((sum, line) => sum + line.debit - line.credit, 0) === 0
const reverse = (args: Record<string, unknown>) => S().reversePurchaseExpense({ ...reversalArgs, ...args } as never)
const payableOf = (purchaseId: number) => S().purchaseExpensePayables.find(row => row.purchaseId === purchaseId)!
const stock1103 = () => S().journal.reduce((total, entry) => total + entry.lines.reduce((sum, line) => line.accountCode === '1103' ? sum + line.debit - line.credit : sum, 0), 0)
const itemsValue = () => S().items.reduce((sum, row) => sum + (row.stockValueMinor ?? Math.round(row.stockQty * row.costMinor)), 0)

describe('عكس استحقاق مصروف فترة غير مسدد — كلي وجزئي', () => {
  it('يعكس الاستحقاق وحده بقيد مستقل ويبقي المصروفات الأخرى كما هي', () => {
    const purchase = post([
      { nameAr: 'خدمة', amountMinor: 500, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة خدمات', payableAccountCode: '2117' },
      { nameAr: 'نولون', amountMinor: 300, method: 'value', paidBy: 'treasury', payAccount: '1101', costTreatment: 'period' },
    ], undefined, { paidMinor: 10000 })
    const doc = reverse({ purchaseId: purchase.id, expenseIndex: 0 })
    const entry = entryOf(doc.journalEntryId)
    expect(entry.sourceType).toBe('purchase_expense_reversal')
    expect(entry.sourceId).toBe(doc.id)
    expect(entry.lines).toEqual([
      { accountCode: '2117', debit: 500, credit: 0, note: 'عكس استحقاق مصروف — خدمة — شركة خدمات' },
      { accountCode: '5108', debit: 0, credit: 500, note: 'عكس مصروف — خدمة — شركة خدمات' },
    ])
    expect(balanced(doc.journalEntryId)).toBe(true)
    expect(doc).toMatchObject({ mode: 'cancel_payable', amountMinor: 500, baseMinor: 500, taxMinor: 0, remainingMinor: 0, payableId: payableOf(purchase.id).id, number: 'PER-0001', date: today })
    expect(payableOf(purchase.id)).toMatchObject({ cancelledMinor: 500, paidMinor: 0, status: 'open' })
    // الفاتورة ومصروفاتها لم تُمسّ.
    expect(S().purchases[0].expenses).toEqual(purchase.expenses)
    expect(S().vouchers).toHaveLength(0)
    // لا سداد فوق الملغى، ولا إلغاء ثانٍ، ولا مسار قديم فوق تسوية جديدة.
    expect(() => S().settlePurchaseExpensePayable({ payableId: payableOf(purchase.id).id, amountMinor: 1, treasury: '1101', date: today })).toThrow(/غير صالح/)
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0 })).toThrow(/لا يوجد متبقٍ غير مسدد/)
    expect(() => S().cancelPurchaseExpensePayable({ payableId: payableOf(purchase.id).id, evidenceReference: 'x', reason: 'y', confirmed: true })).toThrow(/تسويات سابقة/)
    // دليل الحارس المركزي يقبل القيد الجديد.
    expect(() => assertJournalIntegrity([], S().journal, { coa: fullCoa(STANDARD_COA, DEFAULT_TREASURIES), fiscalYears: [] })).not.toThrow()
  })

  it('يعكس المتبقي غير المسدد فقط بعد سداد جزئي ويمنع تجاوزه', () => {
    const purchase = post([{ nameAr: 'خدمة', amountMinor: 1000, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة خدمات', payableAccountCode: '2117' }])
    S().settlePurchaseExpensePayable({ payableId: payableOf(purchase.id).id, amountMinor: 400, treasury: '1101', date: today })
    expect(payableOf(purchase.id)).toMatchObject({ paidMinor: 400, status: 'partial' })
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0, amountMinor: 700 })).toThrow(/أكبر من المتاح 600/)
    const doc = reverse({ purchaseId: purchase.id, expenseIndex: 0, amountMinor: 200 })
    expect(doc).toMatchObject({ amountMinor: 200, baseMinor: 200, remainingMinor: 400 })
    expect(payableOf(purchase.id)).toMatchObject({ paidMinor: 400, cancelledMinor: 200 })
    const second = reverse({ purchaseId: purchase.id, expenseIndex: 0 })
    expect(second).toMatchObject({ amountMinor: 400, remainingMinor: 0, number: 'PER-0002' })
    expect(S().journal.filter(row => row.sourceType === 'purchase_expense_reversal')).toHaveLength(2)
    expect(() => S().settlePurchaseExpensePayable({ payableId: payableOf(purchase.id).id, amountMinor: 1, treasury: '1101', date: today })).toThrow(/غير صالح/)
    // كشف المورد لا يتأثر: المصروف لجهة مستقلة.
    expect(S().getSupplierStatementRows(801).some(row => row.docLabel.includes('PER-'))).toBe(false)
  })
})

describe('ضريبة المدخلات على المصروف — الإشعار والأثر الضريبي', () => {
  it('يعكس حصة الضريبة المثبتة مع اشتراط مرجع الإشعار الضريبي', () => {
    const purchase = post([{ nameAr: 'شحن', amountMinor: 10000, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة الشحن', payableAccountCode: '2117', taxTreatment: 'exclusive', taxPercent: 15 }], undefined, { paidMinor: 10000 })
    const origin = entryOf(purchase.journalEntryId)
    expect(origin.lines.find(line => line.accountCode === '2102')?.debit).toBe(1500)
    expect(payableOf(purchase.id).amountMinor).toBe(11500)
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0, taxNoticeReference: '' })).toThrow(/مرجع الإشعار الضريبي/)
    const before = vatReport(S().journal, { from: '2000-01-01', to: '2999-12-31' })
    const doc = reverse({ purchaseId: purchase.id, expenseIndex: 0, taxNoticeReference: 'إشعار ضريبي 15/2026' })
    expect(doc).toMatchObject({ amountMinor: 11500, baseMinor: 10000, taxMinor: 1500, taxNoticeReference: 'إشعار ضريبي 15/2026' })
    expect(entryOf(doc.journalEntryId).lines).toEqual([
      { accountCode: '2117', debit: 11500, credit: 0, note: 'عكس استحقاق مصروف — شحن — شركة الشحن' },
      { accountCode: '5108', debit: 0, credit: 10000, note: 'عكس مصروف — شحن — شركة الشحن' },
      { accountCode: '2102', debit: 0, credit: 1500, note: 'عكس ض.ق.م مدخلات مصروف — شحن — شركة الشحن' },
    ])
    const after = vatReport(S().journal, { from: '2000-01-01', to: '2999-12-31' })
    expect(before.inputVatMinor - after.inputVatMinor).toBe(1500)
  })

  it('يقسم العكس الجزئي بين الصافي والضريبة ويطابق الإجمالي عند الإقفال', () => {
    const purchase = post([{ nameAr: 'شحن', amountMinor: 10000, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة الشحن', payableAccountCode: '2117', taxTreatment: 'exclusive', taxPercent: 15 }], undefined, { paidMinor: 10000 })
    const first = reverse({ purchaseId: purchase.id, expenseIndex: 0, amountMinor: 5000, taxNoticeReference: 'إشعار 1' })
    expect(first.taxMinor).toBe(Math.round((5000 * 1500) / 11500))
    expect(first.baseMinor).toBe(5000 - first.taxMinor)
    const second = reverse({ purchaseId: purchase.id, expenseIndex: 0, taxNoticeReference: 'إشعار 2' })
    expect(first.taxMinor + second.taxMinor).toBe(1500)
    expect(first.baseMinor + second.baseMinor).toBe(10000)
    expect(first.amountMinor + second.amountMinor).toBe(11500)
  })

  it('يرفض مرجع إشعار ضريبي لمصروف بلا ضريبة مثبتة', () => {
    const purchase = post([{ nameAr: 'خدمة', amountMinor: 500, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة خدمات', payableAccountCode: '2117' }])
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0, taxNoticeReference: 'إشعار' })).toThrow(/لا ضريبة مدخلات مثبتة/)
  })
})

describe('استرداد المصروف المدفوع — الخزينة المحددة ودليل الاسترداد', () => {
  it('يسترد مصروفاً مدفوعاً من الخزينة إلى البنك بسند قيد مستقل', () => {
    const purchase = post([{ nameAr: 'أجار', amountMinor: 2000, method: 'value', paidBy: 'treasury', payAccount: '1101', costTreatment: 'period' }], undefined, { paidMinor: 10000 })
    expect(entryOf(purchase.journalEntryId).lines.find(line => line.accountCode === '1101' && line.credit === 2000)).toBeTruthy()
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury' })).toThrow(/الخزينة/)
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '9999' })).toThrow(/غير موجود/)
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', amountMinor: 3000 })).toThrow(/أكبر من المتاح 2000/)
    const doc = reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', evidenceReference: 'إيصال استرداد 55' })
    expect(doc).toMatchObject({ mode: 'refund_treasury', treasury: '1102', amountMinor: 2000, remainingMinor: 0, payableId: null })
    expect(entryOf(doc.journalEntryId).lines).toEqual([
      { accountCode: '1102', debit: 2000, credit: 0, note: 'استرداد مصروف — أجار' },
      { accountCode: '5108', debit: 0, credit: 2000, note: 'عكس مصروف — أجار' },
    ])
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102' })).toThrow(/لا يوجد مبلغ مدفوع متاح/)
    // لا سند قبض مستقل: القيد هو المستند، ورصيد الخزينة من الدفتر.
    expect(S().vouchers).toHaveLength(0)
  })

  it('يسترد الجزء المدفوع من استحقاق مسدد جزئياً دون المساس بالمتبقي', () => {
    const purchase = post([{ nameAr: 'خدمة', amountMinor: 1000, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة خدمات', payableAccountCode: '2117' }])
    S().settlePurchaseExpensePayable({ payableId: payableOf(purchase.id).id, amountMinor: 600, treasury: '1101', date: today })
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', amountMinor: 700 })).toThrow(/أكبر من المتاح 600/)
    const refund = reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', amountMinor: 600 })
    expect(refund).toMatchObject({ amountMinor: 600, remainingMinor: 0 })
    expect(entryOf(refund.journalEntryId).lines[0]).toEqual({ accountCode: '1102', debit: 600, credit: 0, note: 'استرداد مصروف — خدمة — شركة خدمات' })
    expect(payableOf(purchase.id)).toMatchObject({ paidMinor: 600, refundedMinor: 600 })
    expect(payableOf(purchase.id).cancelledMinor ?? 0).toBe(0)
    // المتبقي غير المسدد يظل قابلاً للعكس أو السداد.
    const cancel = reverse({ purchaseId: purchase.id, expenseIndex: 0 })
    expect(cancel).toMatchObject({ amountMinor: 400, remainingMinor: 0 })
    expect(payableOf(purchase.id)).toMatchObject({ paidMinor: 600, refundedMinor: 600, cancelledMinor: 400 })
  })

  it('يرفض الاسترداد النقدي لمصروف حُمّل على حساب المورد', () => {
    const purchase = post([{ nameAr: 'نولون', amountMinor: 300, method: 'value', paidBy: 'supplier', costTreatment: 'inventory' }])
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1101' })).toThrow(/حُمّل على حساب المورد/)
  })
})

describe('تخفيض دين المورد بالمصروف المحمّل على حسابه', () => {
  it('يقيّد 2101 مديناً بطرف المورد ويظهر في كشف حسابه', () => {
    const purchase = post([{ nameAr: 'نولون', amountMinor: 300, method: 'value', paidBy: 'supplier', costTreatment: 'inventory' }], undefined, { paidMinor: 0 })
    const before = S().getSupplierBalance(801)
    expect(entryOf(purchase.journalEntryId).lines.find(line => line.accountCode === '2101')?.credit).toBe(10300)
    const doc = reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'supplier_credit', evidenceReference: 'إشعار دائن من المورد 9' })
    expect(entryOf(doc.journalEntryId).lines).toEqual([
      { accountCode: '2101', debit: 300, credit: 0, note: 'تخفيض دين المورد بمصروف — نولون', partyKind: 'supplier', partyId: 801 },
      { accountCode: '1103', debit: 0, credit: 300, note: 'خفض تكلفة المخزون المتبقي — نولون' },
    ])
    expect(S().items[0].costMinor).toBe(10000)
    expect(S().getSupplierBalance(801)).toBe(before - 300)
    expect(S().getSupplierStatementRows(801).some(row => row.docLabel.includes('تسوية مصروف شراء PER-0001') && row.debitMinor === 300)).toBe(true)
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'supplier_credit' })).toThrow(/لا يوجد رصيد متاح/)
  })
})

describe('المصروف المحمّل على المخزون — المخزون المتبقي وما بيع ومركز التكلفة', () => {
  it('يخفض تكلفة المخزون المتبقي لنصيبه ويعكس نصيب مابيع على 5101 ويحفظ 1103 = قيمة الأصناف', () => {
    const center = S().addCostCenter({ code: 'CC1', nameAr: 'مركز التوزيع' })
    const purchase = post([{ nameAr: 'نولون', amountMinor: 1000, method: 'value', paidBy: 'treasury', payAccount: '1101', costTreatment: 'inventory', costCenterId: center.id }], [{ itemId: 901, qty: 10, unitPriceMinor: 1000, warehouseId: 1 }], { paidMinor: 10000 })
    const itemAfterPurchase = S().items[0]
    expect(itemAfterPurchase.stockQty).toBe(10)
    expect(itemAfterPurchase.costMinor).toBe(1100)
    expect(purchase.lines[0]).toMatchObject({ expenseShareMinor: 1000, landedUnitCostMinor: 1100 })
    S().postSale({ lines: [{ itemId: 901, nameAr: 'صنف اختبار', qty: 4, unitPriceMinor: 5000, unitCostMinor: 1100, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false, treasury: '1101', paidMinor: 20000 } as never)
    expect(S().items[0].stockQty).toBe(6)
    const stockBefore = stock1103()
    const doc = reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', evidenceReference: 'إيصال استرداد نولون 12' })
    expect(doc).toMatchObject({ amountMinor: 1000, baseMinor: 1000, inventoryMinor: 600, cogsMinor: 400, projectMinor: 0 })
    expect(doc.itemReductions).toEqual([{ itemId: 901, valueMinor: 600 }])
    const lines = entryOf(doc.journalEntryId).lines
    expect(lines.map(line => [line.accountCode, line.debit, line.credit])).toEqual([['1102', 1000, 0], ['1103', 0, 600], ['5101', 0, 400]])
    expect(lines.find(line => line.accountCode === '1103')?.costCenterId).toBeUndefined()
    expect(S().items[0].stockQty).toBe(6)
    expect(S().items[0].stockValueMinor).toBe(itemAfterPurchase.stockValueMinor! - 600 - 4 * 1100)
    expect(S().items[0].costMinor).toBe(1000)
    expect(stock1103()).toBe(stockBefore - 600)
    expect(stock1103()).toBe(itemsValue())
    expect(balanced(doc.journalEntryId)).toBe(true)
    // فاتورة المشروع لا تُنشأ ولا أثر على المشروعات.
    expect(S().projectCosts).toHaveLength(0)
  })

  it('يفرض تكلفة المصروف بالكامل على مابيع حين لم يبق مخزون', () => {
    const purchase = post([{ nameAr: 'جمارك', amountMinor: 500, method: 'value', paidBy: 'supplier', costTreatment: 'inventory' }], [{ itemId: 901, qty: 5, unitPriceMinor: 1000, warehouseId: 1 }], { paidMinor: 5000 })
    S().postSale({ lines: [{ itemId: 901, nameAr: 'صنف اختبار', qty: 5, unitPriceMinor: 5000, unitCostMinor: 1100, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false, treasury: '1101', paidMinor: 25000 } as never)
    expect(S().items[0].stockQty).toBe(0)
    const doc = reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'supplier_credit' })
    expect(doc).toMatchObject({ inventoryMinor: 0, cogsMinor: 500 })
    expect(entryOf(doc.journalEntryId).lines.map(line => line.accountCode)).toEqual(['2101', '5101'])
  })

  it('يعكس ضريبة مصروف محمّل على المخزون حين يثبت القيد أهليتها', () => {
    const purchase = post([{ nameAr: 'نولون', amountMinor: 1000, method: 'value', paidBy: 'payable', costTreatment: 'inventory', beneficiaryName: 'مخلص', payableAccountCode: '2117', taxTreatment: 'exclusive', taxPercent: 15 }], [{ itemId: 901, qty: 10, unitPriceMinor: 1000, warehouseId: 1 }], { paidMinor: 10000 })
    expect(entryOf(purchase.journalEntryId).lines.find(line => line.accountCode === '2102')?.debit).toBe(150)
    expect(entryOf(purchase.journalEntryId).lines.find(line => line.accountCode === '1103')?.debit).toBe(11000)
    expect(purchase.lines[0].expenseShareMinor).toBe(1000)
    const doc = reverse({ purchaseId: purchase.id, expenseIndex: 0, taxNoticeReference: 'إشعار المخلص 3' })
    expect(doc).toMatchObject({ amountMinor: 1150, baseMinor: 1000, taxMinor: 150, inventoryMinor: 1000, cogsMinor: 0 })
    expect(entryOf(doc.journalEntryId).lines.map(line => [line.accountCode, line.debit, line.credit])).toEqual([['2117', 1150, 0], ['1103', 0, 1000], ['2102', 0, 150]])
    expect(S().items[0].costMinor).toBe(1000)
    // ضريبة غير قابلة للخصم: تكلفة المخزون شاملة الضريبة ولا يوجد 2102 للمصروف.
    seed()
    const nonRecoverable = post([{ nameAr: 'نولون', amountMinor: 1000, method: 'value', paidBy: 'payable', costTreatment: 'inventory', beneficiaryName: 'مخلص', payableAccountCode: '2117', taxTreatment: 'exclusive', taxPercent: 15 }], [{ itemId: 901, qty: 10, unitPriceMinor: 1000, warehouseId: 1 }], { paidMinor: 10000, purchaseExpenseTaxRecoverable: false })
    expect(entryOf(nonRecoverable.journalEntryId).lines.some(line => line.accountCode === '2102')).toBe(false)
    const doc2 = reverse({ purchaseId: nonRecoverable.id, expenseIndex: 0 })
    expect(doc2).toMatchObject({ amountMinor: 1150, baseMinor: 1150, taxMinor: 0, inventoryMinor: 1150 })
    expect(S().items[0].costMinor).toBe(1000)
  })

  it('يرفض حين تقل قيمة المخزون الحالية عن نصيب المصروف بدل إخراجها سالبة', () => {
    const purchase = post([{ nameAr: 'نولون', amountMinor: 1000, method: 'value', paidBy: 'treasury', payAccount: '1101', costTreatment: 'inventory' }], [{ itemId: 901, qty: 10, unitPriceMinor: 1000, warehouseId: 1 }], { paidMinor: 10000 })
    useDataStore.setState({ items: [{ ...S().items[0], stockValueMinor: 100 }] })
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102' })).toThrow(/أقل من نصيب المصروف/)
  })
})

describe('المشروع والمركبة — الروابط تبقى وربحية المشروع تُصحح', () => {
  it('يعكس مصروف فاتورة مشروع دائناً 5110 ببند تكلفة عاكس يدخل الربحية', () => {
    S().addCustomer({ nameAr: 'عميل', phone: '', notes: '', taxNumber: '', commercialReg: '', email: '', address: '', city: '', postalCode: '', buildingNo: '', nationalId: '' } as never)
    const customer = S().customers[0]
    const project = S().addProject({ nameAr: 'مشروع', clientId: customer.id, clientName: customer.nameAr, contractValueMinor: 100000, retentionPercent: 0, startDate: today, notes: '' })
    const purchase = post([{ nameAr: 'نولون موقع', amountMinor: 2000, method: 'value', paidBy: 'treasury', payAccount: '1101', costTreatment: 'inventory' }], [{ itemId: 901, qty: 10, unitPriceMinor: 1000, warehouseId: 1 }], { paidMinor: 10000, projectId: project.id })
    expect(S().items[0].stockQty).toBe(0)
    const before = S().getProjectProfit(project.id)
    expect(before.costsMinor).toBe(12000)
    const doc = reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102' })
    expect(doc).toMatchObject({ projectMinor: 2000, inventoryMinor: 0, cogsMinor: 0, projectId: project.id })
    expect(doc.projectCostId).not.toBeNull()
    expect(entryOf(doc.journalEntryId).lines.map(line => line.accountCode)).toEqual(['1102', '5110'])
    const costRow = S().projectCosts.find(row => row.id === doc.projectCostId)!
    expect(costRow).toMatchObject({ projectId: project.id, amountMinor: -2000, source: 'purchase', journalEntryId: doc.journalEntryId })
    expect(S().getProjectCostBreakdown(project.id).totals.purchasesMinor).toBe(10000)
    expect(S().getProjectProfit(project.id).costsMinor).toBe(10000)
    expect(S().items[0].stockQty).toBe(0)
  })

  it('يعكس تحميل مركز المركبة ببند عاكس سالب في دفتر المركبة', () => {
    useDataStore.setState({ vehicles: [{ id: 44, plateNumber: 'د ب 44', vehicleType: 'نقل', defaultDriverId: null, notes: '' }] as never })
    const purchase = post([{ nameAr: 'نقل المركبة', amountMinor: 1000, method: 'value', paidBy: 'payable', costTreatment: 'period', payableAccountCode: '2117', beneficiaryName: 'مالك المركبة', vehicleId: 44, category: 'نولون' }], undefined, { paidMinor: 10000 })
    const original = S().vehicleCostEntries.find(row => row.purchaseId === purchase.id)!
    S().settlePurchaseExpensePayable({ payableId: payableOf(purchase.id).id, amountMinor: 1000, treasury: '1101', date: today })
    const doc = reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1101', evidenceReference: 'استردار من مالك المركبة' })
    const reversalRow = S().vehicleCostEntries.find(row => row.id === doc.vehicleCostEntryId)!
    expect(doc).toMatchObject({ vehicleAmountMinor: 1000 })
    expect(reversalRow).toMatchObject({ vehicleId: 44, amountMinor: -1000, kind: 'internal_revenue', status: 'paid', purchaseId: purchase.id, payableId: payableOf(purchase.id).id, journalEntryId: doc.journalEntryId, reversesVehicleCostEntryId: original.id, category: 'نولون' })
    expect(S().vehicleCostEntries.filter(row => row.vehicleId === 44).reduce((sum, row) => sum + row.amountMinor, 0)).toBe(0)
  })
})

describe('الرفض والحدود — العهدة والعملة والمصروف اللاحق المحمّل والصلاحيات', () => {
  it('يرفض مصروف العهدة ويعكس المصروف اللاحق بقيد اللاحق حسب توزيعه الحالي', () => {
    useDataStore.setState({
      employees: [{ id: 1, nameAr: 'موظف', active: true }] as never,
      custodyFiles: [{ id: 1, fileNumber: 'C-1', employeeId: 1, projectId: null, reason: 'اختبار', notes: '', openedAt: '2026-09-01', status: 'open', settledAt: null, returnedMinor: 0, shortageMinor: 0, settleTreasury: null }] as never,
      custodyTxs: [{ id: 1, fileId: 1, type: 'fund', date: '2026-09-01', amountMinor: 5000, excessMinor: 0, description: 'تمويل', treasury: '1101', projectId: null, purchaseId: null, journalEntryId: 1 }] as never,
      journal: [{ id: 1, entryNumber: 1, date: '2026-09-01', description: 'تمويل عهدة', sourceType: 'payment_voucher', sourceCollection: 'custodyTxs', sourceId: 1, lines: [{ accountCode: '1108', debit: 5000, credit: 0 }, { accountCode: '1101', debit: 0, credit: 5000 }], createdBy: 'اختبار', createdAt: '2026-09-01T00:00:00', reversedByEntryId: null, reversesEntryId: null }],
    })
    const purchase = post([{ nameAr: 'شحن', amountMinor: 1000, method: 'value', paidBy: 'custody', custodyFileId: 1, costTreatment: 'period' }], undefined, { paidMinor: 10000 })
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1101' })).toThrow(/عهدة/)
    // مصروف لاحق محمّل على المخزون: يُعكس بقيد اللاحق وبتوزيعه الحالي بين المخزون المتبقي وما بيع.
    S().addLatePurchaseExpense({ purchaseId: purchase.id, nameAr: 'تخزين', amountMinor: 500, method: 'value', paidBy: 'supplier', date: today })
    expect(S().items[0].costMinor).toBe(10500)
    const lateInventory = reverse({ purchaseId: purchase.id, expenseIndex: 1, mode: 'supplier_credit' })
    expect(lateInventory).toMatchObject({ amountMinor: 500, inventoryMinor: 500, cogsMinor: 0 })
    expect(entryOf(lateInventory.journalEntryId).lines.map(line => line.accountCode)).toEqual(['2101', '1103'])
    expect(S().items[0].costMinor).toBe(10000)
    S().addLatePurchaseExpense({ purchaseId: purchase.id, nameAr: 'أمن', amountMinor: 300, method: 'value', paidBy: 'payable', beneficiaryName: 'شركة أمن', payableAccountCode: '2117', date: today })
    const lateDoc = reverse({ purchaseId: purchase.id, expenseIndex: 2 })
    expect(lateDoc).toMatchObject({ amountMinor: 300, originEntryId: S().journal.filter(row => row.sourceType === 'purchase' && row.sourceId === purchase.id && row.description.startsWith('مصروف لاحق «أمن»'))[0].id })
    expect(entryOf(lateDoc.journalEntryId).lines.map(line => line.accountCode)).toEqual(['2117', '1103'])
    expect(lateDoc).toMatchObject({ inventoryMinor: 300, cogsMinor: 0 })
  })

  it('يرفض فاتورة بعملة أجنبية وغير المرحّلة ويطلب الصلاحية للتأكيد', () => {
    const purchase = post([{ nameAr: 'خدمة', amountMinor: 500, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة خدمات', payableAccountCode: '2117' }])
    expect(() => S().reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: 0, mode: 'cancel_payable', evidenceReference: 'x', reason: 'y', confirmed: false })).toThrow(/أكد التسوية/)
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 7 })).toThrow(/المصروف غير موجود/)
    useDataStore.setState({ purchases: S().purchases.map(row => ({ ...row, fx: { currencyCode: 'USD', amountMinor: 100, ratePpm: 3_750000, decimals: 2 } })) })
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0 })).toThrow(/عملة أجنبية/)
  })

  it('يرفض داخل سنة مالية مقفلة ولا يكتب شيئاً', () => {
    const purchase = post([{ nameAr: 'خدمة', amountMinor: 500, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة خدمات', payableAccountCode: '2117' }])
    useAppStore.setState({ fiscalYears: [{ id: 1, nameAr: 'سنة مقفلة', startDate: '2000-01-01', endDate: '2999-12-31', status: 'closed' }] as never })
    const before = S().journal.length
    expect(() => reverse({ purchaseId: purchase.id, expenseIndex: 0 })).toThrow(/السنة المالية المقفلة/)
    expect(S().journal.length).toBe(before)
    expect(S().purchaseExpenseReversals).toHaveLength(0)
  })
})

describe('الحارس — رسم الأدلة كاملًا عند الكتابة والدمج والاستعادة', () => {
  const snapshot = () => useDataStore.getState() as unknown as Record<string, unknown>
  it('يرفض تعديل سطور القيد أو المستند أو لقطة المصروف أو أثر المخزون', () => {
    const purchase = post([{ nameAr: 'نولون', amountMinor: 1000, method: 'value', paidBy: 'treasury', payAccount: '1101', costTreatment: 'inventory' }], [{ itemId: 901, qty: 10, unitPriceMinor: 1000, warehouseId: 1 }], { paidMinor: 10000 })
    const doc = reverse({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102' })
    expect(() => assertPurchaseExpenseReversalsSafe(snapshot())).not.toThrow()
    const tamper = (patch: Record<string, unknown>) => assertPurchaseExpenseReversalsSafe({ ...snapshot(), ...patch })
    const entry = entryOf(doc.journalEntryId)
    expect(() => tamper({ journal: S().journal.map(row => row.id === entry.id ? { ...row, lines: row.lines.map(line => line.accountCode === '1103' ? { ...line, credit: 999 } : line) } : row) })).toThrow(/غير متطابق/)
    expect(() => tamper({ purchaseExpenseReversals: S().purchaseExpenseReversals.map(row => ({ ...row, evidenceReference: '' })) })).toThrow(/غير متطابق/)
    expect(() => tamper({ purchaseExpenseReversals: S().purchaseExpenseReversals.map(row => ({ ...row, amountMinor: 999 })) })).toThrow(/غير متطابق/)
    expect(() => tamper({ purchaseExpenseReversals: S().purchaseExpenseReversals.map(row => ({ ...row, expenseSnapshot: { ...(row.expenseSnapshot as object), amountMinor: 1 } })) })).toThrow(/غير متطابق/)
    expect(() => tamper({ purchaseExpenseReversals: [] })).toThrow(/غير متطابق/)
    expect(() => tamper({ items: S().items.map(row => ({ ...row, stockQty: 0 })) })).not.toThrow()
    // لقطة بلا قيد التسوية (حذف القيد) تُرفض.
    expect(() => tamper({ journal: S().journal.filter(row => row.id !== entry.id) })).toThrow(/غير متطابق/)
  })

  it('يرفض لقطة مزامنة أو استعادة تحمل تسوية مكررة أو بلا مرجع ضريبي أو مع سداد متزامن للاستحقاق', () => {
    const purchase = post([{ nameAr: 'شحن', amountMinor: 10000, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة الشحن', payableAccountCode: '2117', taxTreatment: 'exclusive', taxPercent: 15 }], undefined, { paidMinor: 10000 })
    const base = JSON.parse(JSON.stringify(useDataStore.getState()))
    const doc = reverse({ purchaseId: purchase.id, expenseIndex: 0, taxNoticeReference: 'إشعار' })
    expect(doc.taxMinor).toBe(1500)
    const snapshot = JSON.parse(JSON.stringify(useDataStore.getState()))
    expect(() => assertJournalSnapshotSafe(structuredClone(snapshot))).not.toThrow()
    const altered = structuredClone(snapshot)
    altered.purchaseExpenseReversals[0].taxNoticeReference = null
    expect(() => assertPurchaseExpenseReversalsSafe(altered)).toThrow(/غير متطابق/)
    expect(() => assertJournalSnapshotSafe(structuredClone(altered))).toThrow(/غير متطابق/)
    expect(() => newJournalEntries(JSON.stringify({ state: altered }), JSON.stringify({ state: snapshot }))).toThrow(/غير متطابق/)
    const removed = structuredClone(snapshot)
    removed.journal = removed.journal.filter((row: { id: number }) => row.id !== doc.journalEntryId)
    expect(() => newJournalEntries(JSON.stringify({ state: removed }), JSON.stringify({ state: snapshot }))).toThrow()
    // جهاز آخر سدد الاستحقاق في أثناء عكسه محلياً: الدمج يُنتج مسدداً وملغىً فوق المبلغ — يُرفض.
    const concurrent = structuredClone(snapshot)
    concurrent.purchaseExpensePayables[0].paidMinor = 11500
    expect(() => mergeConcurrentSnapshots(JSON.stringify({ state: base }), JSON.stringify({ state: snapshot }), JSON.stringify({ state: concurrent }))).toThrow()
    // الدمج السليم (لقطتان متطابقتان محلياً) لا يرمي.
    expect(() => mergeConcurrentSnapshots(JSON.stringify({ state: base }), JSON.stringify({ state: snapshot }), JSON.stringify({ state: base }))).not.toThrow()
  })

  it('يستخرج الأدلة من القيد الأصلي لا من الإعدادات الحالية', () => {
    const purchase = post([{ nameAr: 'خدمة', amountMinor: 500, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة خدمات', payableAccountCode: '2117', taxTreatment: 'exclusive', taxPercent: 15 }], undefined, { paidMinor: 10000 })
    const evidence = resolvePurchaseExpenseEvidence(purchase, 0, entryOf(purchase.journalEntryId))
    expect(evidence).toMatchObject({ treatment: 'period', payoutMinor: 575, taxMinor: 75, payer: 'payable', payableAccount: '2117' })
  })
})
