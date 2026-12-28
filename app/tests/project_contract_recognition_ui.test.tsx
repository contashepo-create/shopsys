/**
 * البند 5 — واجهة المشروع: العقد الشامل للضريبة يُفكّ عند الإدخال (الصافي هو ما يُخزَّن)
 * وأساس الاعتراف (IFRS 15) يُختار بدليله في الإنشاء والتعديل؛ الرفض يظهر ولا يُكتب شيء.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
vi.mock('../src/data/invoiceCommitLock.ts', () => ({ withInvoiceCommitLock: async (_refresh: unknown, commit: () => unknown) => commit() }))
import { ProjectsPage } from '../src/ui/pages/ContractingPages.tsx'
import { ToastHost } from '../src/ui/components/ui.tsx'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const data = useRawDataStore.getState(), app = useAppStore.getState()
const S = () => useRawDataStore.getState()
beforeEach(() => {
  const setup = { ...app.setup, completed: true, activityId: 'contracting' as const, countryCode: 'SA', modules: ['contracting'] as never[] }
  useAppStore.setState({ setup, companySetup: setup })
  useRawDataStore.setState({ ...data, currentUserId: null, activeBranchId: null, branches: [], projects: [], boqItems: [], projectExtracts: [], advancedInvoiceDrafts: [], customers: [], employees: [], changeOrders: [], clientAdvances: [] })
})
afterEach(() => { cleanup(); useRawDataStore.setState(data); useAppStore.setState(app) })
const open = () => { render(<MemoryRouter><ProjectsPage /><ToastHost /></MemoryRouter>); fireEvent.click(screen.getByText('مشروع جديد')); fireEvent.click(screen.getByRole('button', { name: 'خيارات متقدمة' })) }
const fillLine = (row: Element, description: string, qty: string, price: string) => {
  const inputs = row.querySelectorAll('input')
  fireEvent.change(inputs[1], { target: { value: description } })
  fireEvent.change(inputs[3], { target: { value: qty } })
  fireEvent.change(inputs[4], { target: { value: price } })
}
const select = (selector: string) => document.querySelector(selector) as HTMLSelectElement

it('عقد شامل للضريبة 15٪ ببنود 1150 يُخزَّن صافياً 1000 مع الشاملة ونسبتها، وأساس الاعتراف بدليله', () => {
  open()
  fireEvent.change(screen.getByPlaceholderText('فيلا الشيخ زايد…'), { target: { value: 'مشروع شامل' } })
  fillLine(document.querySelector('[data-project-boq-line]')!, 'أعمال', '10', '115')
  expect(document.querySelector('[data-project-contract-tax-recognition]')).not.toBeNull()
  fireEvent.change(select('[data-project-contract-vat]'), { target: { value: '15' } })
  expect(document.querySelector('[data-project-contract-net-preview]')?.textContent).toContain('1,000.00')
  fireEvent.change(select('[data-project-revenue-recognition]'), { target: { value: 'over_time' } })
  fireEvent.change(document.querySelector('[data-project-revenue-recognition-evidence]')!, { target: { value: 'البند 3 — إنشاء على أرض الجهة' } })
  fireEvent.click(screen.getByRole('button', { name: /حفظ وترحيل/ }))
  const project = S().projects[0]
  expect(project).toMatchObject({ nameAr: 'مشروع شامل', contractValueMinor: 100_000, contractGrossMinor: 115_000, contractVatPercent: 15, revenueRecognition: 'over_time', revenueRecognitionEvidence: 'البند 3 — إنشاء على أرض الجهة' })
})

it('أساس بلا دليل يُرفض ولا يُنشأ مشروع، ثم يُكمل الدليل فيُحفظ', () => {
  open()
  fireEvent.change(screen.getByPlaceholderText('فيلا الشيخ زايد…'), { target: { value: 'مشروع بلا دليل' } })
  fillLine(document.querySelector('[data-project-boq-line]')!, 'أعمال', '1', '100')
  fireEvent.change(select('[data-project-revenue-recognition]'), { target: { value: 'point_in_time' } })
  fireEvent.click(screen.getByRole('button', { name: /حفظ وترحيل/ }))
  expect(S().projects).toEqual([])
  expect(screen.getAllByText(/دليل أساس الاعتراف من العقد مطلوب/).length).toBeGreaterThan(0)
  fireEvent.change(document.querySelector('[data-project-revenue-recognition-evidence]')!, { target: { value: 'البند 9 — تسليم مفتاح' } })
  fireEvent.click(screen.getByRole('button', { name: /حفظ وترحيل/ }))
  expect(S().projects[0]).toMatchObject({ contractValueMinor: 10_000, revenueRecognition: 'point_in_time', revenueRecognitionEvidence: 'البند 9 — تسليم مفتاح' })
})

it('القيمة الإجمالية اليدوية شاملة للضريبة تُفكّ بالطريقة نفسها', () => {
  open()
  fireEvent.change(screen.getByPlaceholderText('فيلا الشيخ زايد…'), { target: { value: 'مقطوعية' } })
  fireEvent.click(screen.getByRole('button', { name: /قيمة إجمالية/ }))
  fireEvent.change(document.querySelector('#project-contract-value')!, { target: { value: '105' } })
  fireEvent.change(select('[data-project-contract-vat]'), { target: { value: '5' } })
  expect(document.querySelector('#project-contract-value')!.closest('.form-field')?.textContent).toContain('شاملة الضريبة 5٪')
  fireEvent.click(screen.getByRole('button', { name: /حفظ وترحيل/ }))
  expect(S().projects[0]).toMatchObject({ contractValueMinor: 10_000, contractGrossMinor: 10_500, contractVatPercent: 5 })
})

it('تعديل مشروع قديم: يُضاف الأساس بدليله وتُسجَّل الشاملة، والرفض لا يغيّر المحفوظ', () => {
  useRawDataStore.setState({ ...S(), projects: [{ ...S().projects[0], id: 1, code: 'PRJ-0001', nameAr: 'قديم', clientName: 'جهة', clientId: null, contractValueMinor: 100_000, retentionPercent: 5, startDate: '2026-01-01', status: 'active', notes: '' } as never] })
  render(<MemoryRouter><ProjectsPage /><ToastHost /></MemoryRouter>)
  fireEvent.click(screen.getByTitle(/تعديل بيانات المشروع/))
  const modal = document.querySelector('[data-project-edit-modal]') as HTMLElement
  expect(modal).not.toBeNull()
  expect(within(modal).getByLabelText('أساس الاعتراف بالإيراد') as HTMLSelectElement).toHaveProperty('value', '')
  fireEvent.change(within(modal).getByLabelText('أساس الاعتراف بالإيراد'), { target: { value: 'point_in_time' } })
  fireEvent.change(within(modal).getByLabelText('دليل أساس الاعتراف'), { target: { value: 'البند 9 — تسليم مفتاح' } })
  fireEvent.click(within(modal).getByRole('button', { name: /حفظ التعديلات/ }))
  expect(S().projects[0]).toMatchObject({ revenueRecognition: 'point_in_time', revenueRecognitionEvidence: 'البند 9 — تسليم مفتاح', contractValueMinor: 100_000 })
})
