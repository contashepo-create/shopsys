import { beforeEach, describe, expect, it } from 'vitest'
import { useDataStore } from '../src/data/repo.ts'
import { assertPurchaseExpenseCancellationsSafe } from '../src/core/purchaseExpenseCancellationGuard.ts'
import { mergeConcurrentSnapshots, newJournalEntries } from '../src/data/persistentStorage.ts'
import { assertJournalSnapshotSafe } from '../src/core/ledgerSnapshotGuard.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { todayLocalIso } from '../src/core/time.ts'

const original = useDataStore.getState()
const item = { id: 901, nameAr: 'صنف اختبار', sku: 'TAX-901', barcodes: [], categoryId: 1, baseUnit: 'قطعة', extraUnits: [], costMinor: 0, stockQty: 0, priceMinor: 20000, minQty: 0, trackExpiry: false, trackSerial: false, warrantyMonths: 0, soldByWeight: false, variantColors: [], variantSizes: [], isActive: true, isService: false }
function seed() {
  useDataStore.setState({ ...original, items: [item] as never, suppliers: [{ id: 801, nameAr: 'مورد اختبار', phone: '', notes: '', openingBalanceMinor: 0 }] as never, purchases: [], batches: [], journal: [], warehouses: [{ id: 1, nameAr: 'الرئيسي', code: 'MAIN', isMain: true }] as never, treasuries: [{ code: '1101', nameAr: 'الخزينة', kind: 'cash', openingBalanceMinor: 1000000, isDefault: true }] as never })
}
beforeEach(() => {
  localStorage.setItem('shopsys-app', JSON.stringify({ state: { setup: { allowNegativeTreasury: true } } }))
  seed()
  if (useDataStore.getState().custodyFiles) useDataStore.setState({
    custodyFiles: [{ id: 1, fileNumber: 'C-1', employeeId: 1, projectId: null, reason: 'اختبار', notes: '', openedAt: '2026-09-01', status: 'open', settledAt: null, returnedMinor: 0, shortageMinor: 0, settleTreasury: null }] as never,
    custodyTxs: [{ id: 1, fileId: 1, type: 'fund', date: '2026-09-01', amountMinor: 5000, excessMinor: 0, description: 'تمويل', treasury: '1101', projectId: null, purchaseId: null, journalEntryId: null }] as never,
  })
})

const post = (recoverable: boolean) => useDataStore.getState().postPurchase({ supplierId: 801, date: '2026-09-24', lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000, warehouseId: 1 }], expenses: [{ nameAr: 'شحن', amountMinor: 10000, method: 'value', paidBy: 'supplier', costTreatment: 'inventory', taxTreatment: 'exclusive', taxPercent: 14 }], paidMinor: 0, treasury: '1101', warehouseId: 1, inputVatMinor: 0, purchaseExpenseTaxRecoverable: recoverable, notes: '' })

const postDirectExpense = (paidBy: 'treasury' | 'payable' | 'custody') => useDataStore.getState().postPurchase({
  supplierId: 801, date: '2026-09-24',
  lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000, warehouseId: 1 }],
  expenses: [{ nameAr: 'شحن', amountMinor: 1000, method: 'value', paidBy, costTreatment: 'inventory', taxTreatment: 'exclusive', taxPercent: 14, payAccount: '1101', beneficiaryName: paidBy === 'payable' ? 'شركة الشحن' : undefined, payableAccountCode: '2117', custodyFileId: paidBy === 'custody' ? 1 : undefined }],
  // مصروف الشحن يُدفع مباشرة؛ المدفوع هنا يخص المورد وحده.
  paidMinor: 10000, treasury: '1101', warehouseId: 1, inputVatMinor: 0, purchaseExpenseTaxRecoverable: true, notes: '',
})

describe('ترحيل ضريبة مصروف الشراء في المستودع', () => {
  it('يفصل الضريبة القابلة للاسترداد عن تكلفة المخزون', () => {
    const purchase = post(true)
    const entry = useDataStore.getState().journal.find(row => row.id === purchase.journalEntryId)!
    expect(entry.lines.find(line => line.accountCode === '1103')?.debit).toBe(20000)
    expect(entry.lines.find(line => line.accountCode === '2102')?.debit).toBe(1400)
    expect(entry.lines.find(line => line.accountCode === '2101')?.credit).toBe(21400)
  })
  it('يحمل ضريبة المنشأة المعفاة على تكلفة المخزون', () => {
    const purchase = post(false)
    const entry = useDataStore.getState().journal.find(row => row.id === purchase.journalEntryId)!
    expect(entry.lines.find(line => line.accountCode === '1103')?.debit).toBe(21400)
    expect(entry.lines.some(line => line.accountCode === '2102')).toBe(false)
    expect(entry.lines.find(line => line.accountCode === '2101')?.credit).toBe(21400)
  })

  it.each(['treasury', 'payable', 'custody'] as const)('يبني قيداً متوازناً عندما يدفع مصدر %s مصروف الشحن', (paidBy) => {
    if (paidBy === 'custody') useDataStore.setState({
      employees: [{ id: 1, nameAr: 'موظف', active: true }] as never,
      custodyTxs: [{ ...useDataStore.getState().custodyTxs[0], journalEntryId: 1 }],
      journal: [{ id: 1, entryNumber: 1, date: '2026-09-01', description: 'تمويل', sourceType: 'payment_voucher', sourceCollection: 'custodyTxs', sourceId: 1, lines: [{ accountCode: '1108', debit: 5000, credit: 0 }, { accountCode: '1101', debit: 0, credit: 5000 }], createdBy: 'اختبار', createdAt: '2026-09-01T00:00:00', reversedByEntryId: null, reversesEntryId: null }],
    })
    const purchase = postDirectExpense(paidBy)
    const state = useDataStore.getState()
    const entry = state.journal.find(row => row.id === purchase.journalEntryId)!
    expect(entry.lines.reduce((sum, line) => sum + line.debit - line.credit, 0)).toBe(0)
    expect(purchase.grandTotalMinor).toBe(11000)
    expect(purchase.supplierDueMinor).toBe(10000)
    expect(entry.lines.find(line => line.accountCode === '1103')?.debit).toBe(11000)
    expect(entry.lines.find(line => line.accountCode === '2102')?.debit).toBe(140)
    const directAccount = paidBy === 'treasury' ? '1101' : paidBy === 'payable' ? '2117' : '1108'
    expect(entry.lines.filter(line => line.accountCode === directAccount).reduce((sum, line) => sum + line.credit, 0)).toBe(paidBy === 'treasury' ? 11140 : 1140)
  })

  it('يربط مصروف نقل المركبة بمركز تكلفة المركبة ويثبت استحقاق جهة مستقلة', () => {
    useDataStore.setState({ vehicles: [{ id: 44, plateNumber: 'د ب 44', vehicleType: 'نقل', defaultDriverId: null, notes: '' }] as never })
    const purchase = useDataStore.getState().postPurchase({
      supplierId: 801, date: '2026-09-24',
      lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000, warehouseId: 1 }],
      expenses: [{ nameAr: 'نقل المركبة', amountMinor: 1000, method: 'value', paidBy: 'payable', costTreatment: 'period', payableAccountCode: '2117', beneficiaryName: 'مالك المركبة', vehicleId: 44 }],
      paidMinor: 10000, treasury: '1101', warehouseId: 1, inputVatMinor: 0, purchaseExpenseTaxRecoverable: true, notes: '',
    })
    const state = useDataStore.getState()
    const entry = state.journal.find(row => row.id === purchase.journalEntryId)!
    expect(entry.lines.reduce((sum, line) => sum + line.debit - line.credit, 0)).toBe(0)
    expect(entry.lines.some(line => line.accountCode === '2101')).toBe(false)
    expect(entry.lines.find(line => line.accountCode === '2117')?.credit).toBe(1000)
    expect(state.vehicleCostEntries.find(row => row.purchaseId === purchase.id)).toMatchObject({ vehicleId: 44, amountMinor: 1000, status: 'accrued' })
    expect(purchase.supplierDueMinor).toBe(10000)
  })

  it('يسجل سند صرف فعلياً عند سداد استحقاق مصروف الفاتورة', () => {
    const purchase = postDirectExpense('payable')
    const payable = useDataStore.getState().purchaseExpensePayables.find((row) => row.purchaseId === purchase.id)!
    expect(useDataStore.getState().vouchers).toHaveLength(0)
    const updated = useDataStore.getState().settlePurchaseExpensePayable({ payableId: payable.id, amountMinor: payable.amountMinor, treasury: '1101', date: '2026-09-25' })
    const voucher = useDataStore.getState().vouchers.find((row) => row.purchaseExpensePayableId === payable.id)
    expect(updated.status).toBe('paid')
    expect(voucher).toMatchObject({ kind: 'payment', amountMinor: payable.amountMinor, counterAccountCode: '2117', purchaseExpensePayableId: payable.id })
    const entry = useDataStore.getState().journal.find((row) => row.id === voucher?.journalEntryId)!
    expect(entry.sourceId).toBe(voucher?.id)
    expect(entry.lines.reduce((sum, line) => sum + line.debit - line.credit, 0)).toBe(0)
  })

  it('يمنع عكس سداد الاستحقاق منفرداً من السند أو القيد حتى إن فقد أحد الرابطين', () => {
    const purchase = postDirectExpense('payable')
    const payable = useDataStore.getState().purchaseExpensePayables.find(row => row.purchaseId === purchase.id)!
    useDataStore.getState().settlePurchaseExpensePayable({ payableId: payable.id, amountMinor: 500, treasury: '1101', date: '2026-09-25' })
    const state = useDataStore.getState()
    const voucher = state.vouchers.find(row => row.purchaseExpensePayableId === payable.id)!
    const before = { journal: state.journal, vouchers: state.vouchers, purchaseExpensePayables: state.purchaseExpensePayables, vehicleCostEntries: state.vehicleCostEntries }
    expect(() => state.reverseVoucher(voucher.id, 'تصحيح')).toThrow(/مصروف شراء مرتبط باستحقاق/)
    expect(() => state.reverseEntry(voucher.journalEntryId, 'تصحيح')).toThrow(/مصروف شراء مرتبط باستحقاق/)
    expect(useDataStore.getState()).toMatchObject(before)
    // حتى لو ضاع رابط السند، يظل سجل الاستحقاق دليلاً مستقلاً يمنع العكس.
    useDataStore.setState({ vouchers: state.vouchers.map(row => row.id === voucher.id ? { ...row, purchaseExpensePayableId: null } : row) })
    expect(() => useDataStore.getState().reverseVoucher(voucher.id, 'تصحيح')).toThrow(/مصروف شراء مرتبط باستحقاق/)
    expect(() => useDataStore.getState().reverseEntry(voucher.journalEntryId, 'تصحيح')).toThrow(/مصروف شراء مرتبط باستحقاق/)
    // والعكس: يحمي رابط السند حتى إن فُقدت قائمة قيود السداد.
    useDataStore.setState({ vouchers: state.vouchers, purchaseExpensePayables: state.purchaseExpensePayables.map(row => row.id === payable.id ? { ...row, settlementEntryIds: [] } : row) })
    expect(() => useDataStore.getState().reverseVoucher(voucher.id, 'تصحيح')).toThrow(/مصروف شراء مرتبط باستحقاق/)
    expect(() => useDataStore.getState().reverseEntry(voucher.journalEntryId, 'تصحيح')).toThrow(/مصروف شراء مرتبط باستحقاق/)
  })

  it('لا يكرر ضريبة مصروف الفترة: تظهر مرة في قيد المصروف ومرة واحدة في المدين', () => {
    const purchase = useDataStore.getState().postPurchase({
      supplierId: 801, date: '2026-09-24',
      lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000, warehouseId: 1 }],
      expenses: [{ nameAr: 'نقل داخلي', amountMinor: 1000, method: 'value', paidBy: 'treasury', costTreatment: 'period', taxTreatment: 'exclusive', taxPercent: 14, payAccount: '1101' }],
      paidMinor: 10000, treasury: '1101', warehouseId: 1, inputVatMinor: 0, purchaseExpenseTaxRecoverable: true, notes: '',
    })
    const entry = useDataStore.getState().journal.find(row => row.id === purchase.journalEntryId)!
    expect(entry.lines.reduce((sum, line) => sum + line.debit - line.credit, 0)).toBe(0)
    expect(entry.lines.filter(line => line.accountCode === '2102').reduce((sum, line) => sum + line.debit, 0)).toBe(140)
    expect(entry.lines.find(line => line.accountCode === '5108')?.debit).toBe(1000)
    expect(purchase.supplierDueMinor).toBe(10000)
  })

  it('يلغي استحقاق مصروف فترة واحد مؤكد بقيد مستقل دون المساس بالآخر أو تسجيل قبض', () => {
    const purchase = useDataStore.getState().postPurchase({ supplierId: 801, date: '2026-09-24', lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000 }], expenses: [
      { nameAr: 'خدمة أ', amountMinor: 1000, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'الجهة أ', payableAccountCode: '2117' },
      { nameAr: 'خدمة ب', amountMinor: 2000, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'الجهة ب', payableAccountCode: '2117' },
    ], paidMinor: 0, notes: '' })
    const before = useDataStore.getState()
    const [first, second] = before.purchaseExpensePayables.filter(row => row.purchaseId === purchase.id)
    const args = { payableId: first.id, evidenceReference: 'إشعار الجهة 123', reason: 'إلغاء الخدمة', confirmed: true }
    expect(() => before.cancelPurchaseExpensePayable({ ...args, confirmed: false })).toThrow(/أكد/)
    expect(useDataStore.getState().journal).toBe(before.journal)
    useDataStore.setState({ loggedOut: true })
    expect(() => useDataStore.getState().cancelPurchaseExpensePayable(args)).toThrow(/تسجيل الدخول/)
    useDataStore.setState({ loggedOut: false })
    const entry = before.cancelPurchaseExpensePayable(args)
    expect(entry.lines).toEqual([{ accountCode: '2117', debit: 1000, credit: 0 }, { accountCode: '5108', debit: 0, credit: 1000 }])
    expect(entry.purchaseExpenseCancellation).toMatchObject({ purchaseId: purchase.id, expenseIndex: 0, evidenceReference: 'إشعار الجهة 123' })
    const after = useDataStore.getState()
    expect(after.items).toBe(before.items)
    expect(after.purchases).toBe(before.purchases)
    expect(after.vouchers).toBe(before.vouchers)
    expect(after.purchaseExpensePayables.find(row => row.id === second.id)).toEqual(second)
    expect(() => after.cancelPurchaseExpensePayable(args)).toThrow(/بالفعل/)
    expect(() => after.settlePurchaseExpensePayable({ payableId: first.id, amountMinor: 1000, treasury: '1101', date: '2026-09-25' })).toThrow(/ملغى/)
    const paid = after.settlePurchaseExpensePayable({ payableId: second.id, amountMinor: 1000, treasury: '1101', date: '2026-09-25' })
    expect(paid.status).toBe('partial')
    assertPurchaseExpenseCancellationsSafe(useDataStore.getState() as never)
    // حذف الإثبات أو إلحاق سداد به عبر لقطة لا يُقبل حتى لو بقي القيد متوازناً.
    const snapshot = JSON.parse(JSON.stringify(useDataStore.getState()))
    expect(() => assertJournalSnapshotSafe(structuredClone(snapshot))).not.toThrow()
    const altered = structuredClone(snapshot)
    altered.purchaseExpensePayables.find((row: { id: number }) => row.id === first.id).paidMinor = 500
    expect(() => assertPurchaseExpenseCancellationsSafe(altered)).toThrow(/غير متطابق/)
    expect(() => assertJournalSnapshotSafe(structuredClone(altered))).toThrow(/غير متطابق/)
    expect(() => newJournalEntries(JSON.stringify({ state: altered }), JSON.stringify({ state: snapshot }))).toThrow(/غير متطابق/)
    const removed = structuredClone(snapshot)
    removed.journal = removed.journal.filter((row: { id: number }) => row.id !== entry.id)
    expect(() => newJournalEntries(JSON.stringify({ state: removed }), JSON.stringify({ state: snapshot }))).toThrow(/النسخة|الدفتر/)
    const changedProof = structuredClone(snapshot)
    changedProof.journal.find((row: { id: number }) => row.id === entry.id).purchaseExpenseCancellation.reason = 'سبب آخر'
    expect(() => newJournalEntries(JSON.stringify({ state: changedProof }), JSON.stringify({ state: snapshot }))).toThrow(/تغيّر بيانات القيد/)
    const concurrent = structuredClone(snapshot)
    concurrent.vouchers.push({ id: 9000, purchaseExpensePayableId: first.id })
    expect(() => mergeConcurrentSnapshots(JSON.stringify({ state: before }), JSON.stringify({ state: snapshot }), JSON.stringify({ state: concurrent }))).toThrow()
  })

  it('يرفض إلغاء الاستحقاق بعد سداد جزئي أو في سنة مقفلة دون أي أثر', () => {
    const purchase = useDataStore.getState().postPurchase({ supplierId: 801, date: '2026-01-01', lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000 }], expenses: [{ nameAr: 'خدمة', amountMinor: 1000, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'الجهة', payableAccountCode: '2117' }], paidMinor: 0, notes: '' })
    const payable = useDataStore.getState().purchaseExpensePayables.find(row => row.purchaseId === purchase.id)!
    const args = { payableId: payable.id, evidenceReference: 'إشعار 123', reason: 'إلغاء', confirmed: true }
    const savedYears = useAppStore.getState().fiscalYears
    const day = todayLocalIso(), year = Number(day.slice(0, 4))
    useAppStore.setState({ fiscalYears: [{ id: 1, nameAr: 'سنة مقفلة', startDate: `${year}-01-01`, endDate: `${year}-12-31`, status: 'closed' }] })
    const journal = useDataStore.getState().journal
    try { expect(() => useDataStore.getState().cancelPurchaseExpensePayable(args)).toThrow(/مقفلة/) } finally { useAppStore.setState({ fiscalYears: savedYears }) }
    expect(useDataStore.getState().journal).toBe(journal)
    const savedSetup = useAppStore.getState().companySetup
    useAppStore.setState({ companySetup: { ...savedSetup, allowNegativeTreasury: true } })
    try { useDataStore.getState().settlePurchaseExpensePayable({ payableId: payable.id, amountMinor: 500, treasury: '1101', date: day }) } finally { useAppStore.setState({ companySetup: savedSetup }) }
    const before = useDataStore.getState()
    expect(() => before.cancelPurchaseExpensePayable(args)).toThrow(/غير مسدد/)
    expect(useDataStore.getState().journal).toBe(before.journal)
  })

  it('يرفض إلغاء المصروف الضريبي أو المسدد ولا يكتب قيداً', () => {
    const taxed = postDirectExpense('payable')
    const payable = useDataStore.getState().purchaseExpensePayables.find(row => row.purchaseId === taxed.id)!
    const before = useDataStore.getState()
    expect(() => before.cancelPurchaseExpensePayable({ payableId: payable.id, evidenceReference: '123', reason: 'إلغاء', confirmed: true })).toThrow(/مصروف فترة معفى/)
    expect(useDataStore.getState().journal).toBe(before.journal)
  })

  it('لا يحذف أو يغير مصروف المورد تلقائياً عند تعديل الفاتورة', () => {
    const purchase = useDataStore.getState().postPurchase({ supplierId: 801, date: '2026-09-24', lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000 }], expenses: [{ nameAr: 'شحن', amountMinor: 1000, method: 'value', paidBy: 'supplier' }], paidMinor: 0, notes: '' })
    const before = useDataStore.getState()
    const args = { purchaseId: purchase.id, lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000 }], paidMinor: 0, treasury: '1101', reason: 'تصحيح', einvoiceActive: false }
    for (const expenses of [[], [{ ...purchase.expenses[0], amountMinor: 500 }]]) {
      expect(() => before.editPurchase({ ...args, expenses })).toThrow(/لا يمكن إضافة أو حذف أو تغيير مصروف/)
      expect(useDataStore.getState().journal).toBe(before.journal)
      expect(useDataStore.getState().items).toBe(before.items)
      expect(useDataStore.getState().purchases).toBe(before.purchases)
    }
    // إعادة بناء مصروف مخزني بسيط لم يتغير تظل متاحة.
    expect(before.editPurchase({ ...args, expenses: purchase.expenses }).expenses).toEqual(purchase.expenses)
  })

  it('لا يضيف مصروفاً أو يعيد بناء مصروف ضريبي عبر تعديل الفاتورة', () => {
    const plain = useDataStore.getState().postPurchase({ supplierId: 801, date: '2026-09-24', lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000 }], expenses: [], paidMinor: 0, notes: '' })
    const args = { purchaseId: plain.id, lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000 }], paidMinor: 0, treasury: '1101', reason: 'تصحيح', einvoiceActive: false }
    const journal = useDataStore.getState().journal
    expect(() => useDataStore.getState().editPurchase({ ...args, expenses: [{ nameAr: 'شحن', amountMinor: 1000, method: 'value' }] })).toThrow(/لا يمكن إضافة أو حذف أو تغيير مصروف/)
    expect(useDataStore.getState().journal).toBe(journal)
    const taxed = post(true)
    const before = useDataStore.getState()
    expect(() => before.editPurchase({ ...args, purchaseId: taxed.id, expenses: taxed.expenses })).toThrow(/مصروف لاحق أو ضريبي/)
    expect(useDataStore.getState().journal).toBe(before.journal)
    expect(useDataStore.getState().purchases).toBe(before.purchases)
    expect(useDataStore.getState().items).toBe(before.items)
  })

  it('لا يترك ساق صرف قديمة عند تعديل فاتورة شراء أجنبية', () => {
    const state = useDataStore.getState()
    state.postVoucher({ kind: 'receipt', treasury: '1101', counterAccountCode: '4101', amountMinor: 1000, description: 'حيازة العملة', fx: { currencyCode: 'USD', amountMinor: 100, ratePpm: 10000000, decimals: 2 }, bookCurrencyCode: 'EGP', bookDecimals: 2 })
    const purchase = state.postPurchase({ supplierId: 801, date: '2026-09-24', lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000, warehouseId: 1 }], expenses: [], paidMinor: 1000, treasury: '1101', warehouseId: 1, notes: '', fx: { currencyCode: 'USD', amountMinor: 100, ratePpm: 10000000, decimals: 2 }, bookCurrencyCode: 'EGP', bookDecimals: 2 })
    const journal = useDataStore.getState().journal
    const items = useDataStore.getState().items
    expect(() => state.editPurchase({ purchaseId: purchase.id, lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000, warehouseId: 1 }], expenses: [], paidMinor: 0, treasury: '1101', reason: 'تصحيح', einvoiceActive: false })).toThrow(/عملة أجنبية/)
    expect(useDataStore.getState().journal).toBe(journal)
    expect(useDataStore.getState().items).toBe(items)
  })

})
