import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { DailyWorkersPage } from '../src/ui/pages/ContractingDepthPages.tsx'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState()
afterEach(() => { cleanup(); useRawDataStore.setState(original); useAppStore.setState(app) })
it('يسجل نصف يوم بأجر محسوب أو مبلغ مختلف دون تغيير أجر العامل', () => {
  useRawDataStore.setState({ ...original, currentUserId: null, branches: [], activeBranchId: null, dailyWorkers: [], dailyWorkRecords: [] })
  const worker = useRawDataStore.getState().addDailyWorker({ nameAr: 'عامل', phone: '', dailyWageMinor: 18000 })
  render(<DailyWorkersPage />)
  fireEvent.click(screen.getByText('+ يوم عمل'))
  let modal = screen.getByText('تسجيل يوم عمل').closest('[role="dialog"]') ?? document.body
  const days = within(modal as HTMLElement).getByText('عدد الأيام').parentElement!.querySelector('input')!
  fireEvent.change(days, { target: { value: '0.5' } })
  fireEvent.click(within(modal as HTMLElement).getByText('تسجيل'))
  expect(useRawDataStore.getState().dailyWorkRecords[0].wageMinor).toBe(9000)
  fireEvent.click(screen.getByText('+ يوم عمل'))
  modal = screen.getByText('تسجيل يوم عمل').closest('[role="dialog"]') ?? document.body
  fireEvent.change(within(modal as HTMLElement).getByLabelText('أجر سجل العمل'), { target: { value: '75' } })
  fireEvent.click(within(modal as HTMLElement).getByText('تسجيل'))
  expect(useRawDataStore.getState().dailyWorkRecords[1].wageMinor).toBe(7500)
  expect(useRawDataStore.getState().dailyWorkers.find(w => w.id === worker.id)?.dailyWageMinor).toBe(18000)
})
