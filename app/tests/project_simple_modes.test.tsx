import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ProjectsPage } from '../src/ui/pages/ContractingPages.tsx'
import { ProjectExpenseWindowView } from '../src/ui/windows/ProjectExpenseWindowView.tsx'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState()
afterEach(() => { cleanup(); useRawDataStore.setState(original); useAppStore.setState(app) })
it('المشروع مبسط افتراضياً ويحتفظ بالقيم المتقدمة عند التبديل', () => {
  useRawDataStore.setState({ ...original, currentUserId: null, projects: [], branches: [], activeBranchId: null })
  render(<MemoryRouter><ProjectsPage /></MemoryRouter>)
  fireEvent.click(screen.getByText('مشروع جديد'))
  const contractType = document.querySelector<HTMLSelectElement>('[data-project-contract-type]')!
  expect(contractType.closest('[hidden]')).not.toBeNull()
  expect(document.querySelector('[data-project-contract-vat]')?.closest('[hidden]')).not.toBeNull()
  fireEvent.click(document.querySelector('[data-project-advanced-toggle]')!)
  expect(contractType.closest('[hidden]')).toBeNull()
  fireEvent.change(contractType, { target: { value: 'lump_sum' } })
  fireEvent.click(document.querySelector('[data-project-advanced-toggle]')!)
  expect(contractType.closest('[hidden]')).not.toBeNull()
  expect(contractType.value).toBe('lump_sum')
  expect(screen.getByText(/توجد تفاصيل متقدمة مدخلة/)).toBeTruthy()
})
it('المصروف مبسط افتراضياً دون إخفاء السداد أو خيارات الضريبة', () => {
  useRawDataStore.setState({ ...original, currentUserId: null, projects: [], branches: [], activeBranchId: null })
  useRawDataStore.getState().addProject({ nameAr: 'مشروع', clientName: '', contractValueMinor: 10000, retentionPercent: 0, startDate: '2025-01-01', notes: '' })
  render(<MemoryRouter><ProjectExpenseWindowView /></MemoryRouter>)
  const advanced = document.querySelector('[data-expense-advanced-fields]')!
  expect(advanced.classList.contains('hidden')).toBe(true)
  expect(document.querySelector('[data-expense-paid-now]')).toBeTruthy()
  expect(document.querySelector('[data-expense-tax-mode]')).toBeTruthy()
  fireEvent.click(document.querySelector('[data-expense-advanced-toggle]')!)
  expect(advanced.classList.contains('hidden')).toBe(false)
  fireEvent.change(screen.getByPlaceholderText('توريد مواد ومصنعيات موقع…'), { target: { value: 'بيان محفوظ' } })
  fireEvent.click(document.querySelector('[data-expense-advanced-toggle]')!)
  expect(advanced.classList.contains('hidden')).toBe(true)
  expect(screen.getByText(/توجد خيارات متقدمة مدخلة/)).toBeTruthy()
})
