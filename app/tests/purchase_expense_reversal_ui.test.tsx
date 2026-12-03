import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { draftFromCategory } from '../src/core/items.ts'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { PurchasesPage } from '../src/ui/pages/PurchasesPage.tsx'
import { printModelWithTemplate } from '../src/ui/print/printDoc.ts'

vi.mock('../src/data/invoiceCommitLock.ts', () => ({ withInvoiceCommitLock: async (_refresh: unknown, commit: () => unknown) => commit() }))
vi.mock('../src/ui/print/printDoc.ts', () => ({ printModelWithTemplate: vi.fn() }))
const original = useRawDataStore.getState(), originalApp = useAppStore.getState()
beforeEach(() => {
  const setup = { ...originalApp.setup, completed: true, countryCode: 'SA', activityId: 'grocery' as const, vatPercent: 15, taxRegistrationStatus: 'registered' as const, allowNegativeTreasury: true }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({
    ...original, currentUserId: null, loggedOut: false, activeBranchId: null, branches: [],
    suppliers: [{ id: 7, nameAr: 'مورد', phone: '', active: true }] as never,
    items: [{ ...draftFromCategory(undefined, 'EXPENSE'), id: 1, nameAr: 'سلعة', costMinor: 3000, priceMinor: 5000, stockQty: 0 }] as never,
    treasuries: [
      { code: '1101', nameAr: 'الخزينة', kind: 'cash', openingBalanceMinor: 5_000_000, isDefault: true },
      { code: '1102', nameAr: 'البنك', kind: 'bank', openingBalanceMinor: 0, isDefault: false },
    ] as never,
    purchases: [], purchaseReturns: [], purchaseExpensePayables: [], purchaseExpenseReversals: [], vehicleCostEntries: [], projectCosts: [],
    vouchers: [], journal: [], warehouses: [{ id: 1, nameAr: 'الرئيسي', code: 'MAIN', isMain: true }] as never, batches: [], serials: [],
  })
})
afterEach(() => { cleanup(); useRawDataStore.setState(original); useAppStore.setState(originalApp) })

it('يعرض حالة كل مصروف ويعاين القيد ويسجل التسوية بعد التأكيد والمرجع والسبب', async () => {
  const purchase = useRawDataStore.getState().postPurchase({ supplierId: 7, date: '2026-01-01', lines: [{ itemId: 1, qty: 2, unitPriceMinor: 3000, warehouseId: 1 }], expenses: [{ nameAr: 'خدمة', amountMinor: 500, method: 'value', paidBy: 'treasury', payAccount: '1101', costTreatment: 'period', taxTreatment: 'inclusive', taxPercent: 15 }], paidMinor: 6000, treasury: '1101', warehouseId: 1, inputVatMinor: 0, purchaseExpenseTaxRecoverable: true, notes: '' })
  render(<MemoryRouter><PurchasesPage /></MemoryRouter>)
  fireEvent.click(screen.getByTitle('عرض الفاتورة وقيدها'))
  fireEvent.click(screen.getByRole('button', { name: 'تسوية هذا المصروف' }))
  const submit = screen.getByRole('button', { name: 'تسجيل تسوية هذا المصروف فقط' }) as HTMLButtonElement
  expect(submit.disabled).toBe(true)
  // المعاينة تُظهر القيد قبل الكتابة: الاسترداد يشمل الضريبة المثبتة في القيد الأصلي.
  const note = screen.getByRole('note', { name: 'معاينة قيد التسوية' })
  expect(note.textContent).toContain('ضريبة مدخلات معكوسة')
  expect(note.textContent).toContain('يلزم مرجع الإشعار الضريبي')
  fireEvent.change(screen.getByRole('option', { name: /البنك$/ }).closest('select')!, { target: { value: '1102' } })
  fireEvent.change(screen.getByLabelText('مرجع مستند التسوية'), { target: { value: 'إشعار دائن 88' } })
  fireEvent.change(screen.getByLabelText('سبب التسوية'), { target: { value: 'ألغت الجهة الخدمة' } })
  fireEvent.click(screen.getByRole('checkbox', { name: /أؤكد وقوع/ }))
  // الضريبة المثبتة لا تُعكس دون مرجع الإشعار الضريبي.
  expect(submit.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('مرجع الإشعار الضريبي'), { target: { value: 'TN-15' } })
  expect(submit.disabled).toBe(false)
  fireEvent.click(submit)
  await waitFor(() => expect(useRawDataStore.getState().purchaseExpenseReversals).toHaveLength(1))
  const doc = useRawDataStore.getState().purchaseExpenseReversals[0]
  expect(doc).toMatchObject({ purchaseId: purchase.id, expenseIndex: 0, mode: 'refund_treasury', treasury: '1102', amountMinor: 500, baseMinor: 435, taxMinor: 65, taxNoticeReference: 'TN-15', evidenceReference: 'إشعار دائن 88', reason: 'ألغت الجهة الخدمة' })
  expect(useRawDataStore.getState().journal.find(row => row.id === doc.journalEntryId)?.lines).toEqual([
    { accountCode: '1102', debit: 500, credit: 0, note: 'استرداد مصروف — خدمة' },
    { accountCode: '5108', debit: 0, credit: 435, note: 'عكس مصروف — خدمة' },
    { accountCode: '2102', debit: 0, credit: 65, note: 'عكس ض.ق.م مدخلات مصروف — خدمة' },
  ])
  // الفاتورة وباقي المصروفات لم تتغير؛ التسوية مستند مستقل برقمها ومرجعها، والخزينة الأصلية لم تُمس.
  expect(useRawDataStore.getState().purchases.find(row => row.id === purchase.id)?.expenses).toEqual(purchase.expenses)
  expect(useRawDataStore.getState().journal.filter(row => row.sourceType === 'purchase')).toHaveLength(1)
  expect(screen.getAllByText(/PER-0001/).length).toBeGreaterThan(0)
  // الطباعة: مستند التسوية يحمل رقمه وأطراف قيده وأدلته وسببه.
  fireEvent.click(screen.getByRole('button', { name: /طباعة مستند التسوية PER-0001/ }))
  fireEvent.click(screen.getByRole('button', { name: /طباعة الآن/ }))
  const model = vi.mocked(printModelWithTemplate).mock.calls.at(-1)?.[0]
  expect(model).toMatchObject({ docTitle: expect.stringContaining('تسوية مصروف شراء'), invoiceNumber: 'PER-0001', totalMinor: 500 })
  expect(model?.rows.map(row => row.totalMinor)).toEqual([500, 435, 65])
  expect(model?.footerText).toContain('إشعار دائن 88')
  expect(model?.footerText).toContain('TN-15')
  expect(model?.footerText).toContain('ألغت الجهة الخدمة')
  expect(model?.footerText).toContain(purchase.invoiceNumber)
})
