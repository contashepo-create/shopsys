import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { draftFromCategory } from '../src/core/items.ts'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { PurchasesPage } from '../src/ui/pages/PurchasesPage.tsx'

vi.mock('../src/data/invoiceCommitLock.ts', () => ({ withInvoiceCommitLock: async (_refresh: unknown, commit: () => unknown) => commit() }))
const original = useRawDataStore.getState(), originalApp = useAppStore.getState()
beforeEach(() => {
  const setup = { ...originalApp.setup, completed: true, countryCode: 'EG', activityId: 'grocery' as const, vatPercent: 0, taxRegistrationStatus: 'exempt' as const }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({ ...original, currentUserId: null, loggedOut: false, activeBranchId: null, branches: [], suppliers: [{ id: 7, nameAr: 'مورد', phone: '', active: true }] as never, items: [{ ...draftFromCategory(undefined, 'EXPENSE'), id: 1, nameAr: 'سلعة', costMinor: 3000, priceMinor: 5000, stockQty: 0 }], purchases: [], purchaseReturns: [], purchaseExpensePayables: [], vouchers: [], journal: [], warehouses: [], batches: [], serials: [] })
})
afterEach(() => { cleanup(); useRawDataStore.setState(original); useAppStore.setState(originalApp) })
it('يتطلب تأكيداً ومرجعاً وسبباً ويلغي المصروف المختار وحده', async () => {
  const purchase = useRawDataStore.getState().postPurchase({ supplierId: 7, date: '2026-01-01', lines: [{ itemId: 1, qty: 1, unitPriceMinor: 3000 }], expenses: [{ nameAr: 'خدمة', amountMinor: 500, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة خدمات', payableAccountCode: '2117' }], paidMinor: 0, notes: '' })
  render(<MemoryRouter><PurchasesPage /></MemoryRouter>)
  fireEvent.click(screen.getByTitle('عرض الفاتورة وقيدها'))
  fireEvent.click(screen.getByRole('button', { name: 'تأكيد إلغاء هذا الاستحقاق' }))
  const submit = screen.getByRole('button', { name: 'تسجيل إلغاء هذا المصروف فقط' }) as HTMLButtonElement
  expect(submit.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('مرجع مستند إلغاء الاستحقاق'), { target: { value: 'إشعار 123' } })
  fireEvent.change(screen.getByLabelText('سبب إلغاء الاستحقاق'), { target: { value: 'ألغت الجهة الخدمة' } })
  fireEvent.click(screen.getByRole('checkbox', { name: /أؤكد أن الجهة/ }))
  expect(submit.disabled).toBe(false)
  fireEvent.click(submit)
  await waitFor(() => expect(screen.getByText(/أُلغي الاستحقاق/)).toBeTruthy())
  const state = useRawDataStore.getState()
  expect(state.purchases.find(row => row.id === purchase.id)?.expenses).toEqual(purchase.expenses)
  expect(state.journal.filter(row => row.sourceType === 'purchase_expense_cancel')).toHaveLength(1)
  expect(state.vouchers).toHaveLength(0)
})
