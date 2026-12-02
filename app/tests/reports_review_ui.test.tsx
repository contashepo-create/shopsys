import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ReportsPage } from '../src/ui/pages/ReportsPage.tsx'
import { ToastHost } from '../src/ui/components/ui.tsx'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { computeTotals, type CartLine } from '../src/core/pos.ts'

const original = useRawDataStore.getState()
const app = useAppStore.getState()
afterEach(() => { cleanup(); useRawDataStore.setState(original); useAppStore.setState(app); vi.unstubAllGlobals() })
const mount = () => render(<MemoryRouter><ReportsPage /><ToastHost /></MemoryRouter>)
const configure = () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))
  useRawDataStore.setState({ ...original, loggedOut: false, currentUserId: null, activeBranchId: null, sales: [], saleReturns: [], journal: [] })
  useAppStore.setState({ ...app, setup: { ...app.setup, completed: true, activityId: 'grocery', modules: ['pos', 'inventory', 'purchases'] } })
}

it('يحجب التقارير حتى اكتمال فترة مخصصة صحيحة ثم يعيد إظهارها', () => {
  configure(); mount()
  expect(screen.getByText(/إجمالي فواتير البيع/)).toBeTruthy()
  fireEvent.click(screen.getByText('مخصصة'))
  expect(screen.getByRole('alert').textContent).toContain('أدخل تاريخ البداية والنهاية')
  expect(screen.queryByText(/إجمالي فواتير البيع/)).toBeNull()
  fireEvent.change(screen.getByLabelText('بداية الفترة المخصصة'), { target: { value: '2026-02-01' } })
  fireEvent.change(screen.getByLabelText('نهاية الفترة المخصصة'), { target: { value: '2026-01-01' } })
  expect(screen.getByRole('alert').textContent).toContain('تاريخ البداية يجب ألا يتجاوز')
  expect(screen.queryByText(/إجمالي فواتير البيع/)).toBeNull()
  fireEvent.change(screen.getByLabelText('نهاية الفترة المخصصة'), { target: { value: '2026-02-28' } })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByText(/إجمالي فواتير البيع/)).toBeTruthy()
  expect(screen.queryByText(/منها غير الكاشير/)).toBeNull()
})

it('يحجب تحليل الأصناف فقط عند عدم تطابق تكلفة المستند المحفوظة', () => {
  configure()
  const lines: CartLine[] = [{ itemId: 1, nameAr: 'صنف اختبار', qty: 1, unitPriceMinor: 100, unitCostMinor: 20, discountPercent: 0, soldByWeight: false }]
  const totals = { ...computeTotals(lines, 0, 0, false, 2), cogsMinor: 99 }
  const now = new Date().toISOString()
  useRawDataStore.setState({ sales: [{ id: 1, invoiceNumber: 'S1', date: now, customerId: null, payment: 'cash', lines, totals, roundingVersion: 2 }] } as never)
  mount()
  const button = document.querySelector<HTMLButtonElement>('[data-report-tab="items"]')!
  fireEvent.click(button)
  expect(screen.getByRole('alert').textContent).toContain('تحليل الأصناف وABC والربح حسب الدرجة محجوب')
  expect(screen.queryByText('🔠 تحليل ABC — تصنيف الأصناف بمساهمتها بالإيراد')).toBeNull()
  expect(screen.queryByText('هامش الربح')).toBeNull()
  expect(screen.getByText(/إجمالي فواتير البيع/)).toBeTruthy()
})
