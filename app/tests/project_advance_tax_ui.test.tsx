import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
const lock = vi.hoisted(() => ({ calls: 0 }))
vi.mock('../src/data/invoiceCommitLock.ts', () => ({ withInvoiceCommitLock: async (_refresh: unknown, commit: () => unknown) => { lock.calls++; return commit() } }))
import { ProjectsPage } from '../src/ui/pages/ContractingPages.tsx'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { ToastHost, useToast } from '../src/ui/components/ui.tsx'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
  const setup = { ...app.setup, completed: true, activityId: 'contracting' as const, countryCode: 'SA', taxRegistrationStatus: 'registered' as const, vatPercent: 15, modules: ['contracting'] as never[], allowNegativeTreasury: true }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({ ...original, currentUserId: null, activeBranchId: null, branches: [], projects: [], boqItems: [], projectExtracts: [], projectSurveys: [], projectExtractDrafts: [], projectCloseouts: [], clientAdvances: [], clientAdvanceRefunds: [], changeOrders: [], projectTasks: [], projectCosts: [], subContracts: [], customers: [], employees: [], journal: [], treasuries: [{ code: '1101', nameAr: 'الخزينة', kind: 'cash', isDefault: true }] })
  S().addProject({ nameAr: 'مشروع اختبار', clientName: '', contractValueMinor: 20000, retentionPercent: 0, startDate: '2025-01-01', notes: '' })
  lock.calls = 0; useToast.setState({ msg: null, kind: 'success' })
})
afterEach(() => { cleanup(); useRawDataStore.setState(original); useAppStore.setState(app) })
function open() {
  render(<MemoryRouter><ProjectsPage /><ToastHost /></MemoryRouter>)
  fireEvent.click(screen.getByTitle('دفعة مقدمة من العميل'))
  return within(screen.getByRole('dialog'))
}
const saveButton = () => screen.getByRole('button', { name: /استلام الدفعة/ }) as HTMLButtonElement

it('النافذة السعودية تبدأ على القرار الموثق بلا خيار «بدون توثيق»، ولا تُسجَّل الدفعة قبل إكمال المستند والتأكيد', async () => {
  const modal = open()
  const select = modal.getByLabelText('الواقعة الضريبية للدفعة') as HTMLSelectElement
  expect(Array.from(select.options).map(option => option.value)).toEqual(['taxed', 'none'])
  expect(select.value).toBe('taxed')
  fireEvent.change(modal.getByLabelText('قيمة الدفعة'), { target: { value: '115' } })
  expect(saveButton().disabled).toBe(true)
  // بلا مرجع مستند: المعاينة تُظهر نص الرفض والزر معطّل
  expect(modal.getAllByRole('alert').map(node => node.textContent).join(' ')).toMatch(/مرجع المستند الضريبي/)
  fireEvent.change(modal.getByLabelText('مرجع مستند ضريبة الدفعة'), { target: { value: 'VAT-ADV-1' } })
  expect(modal.getByLabelText('معاينة ضريبة الدفعة').textContent).toMatch(/المقبوض .* = صافي الالتزام .* \+ ضريبة 2102/)
  expect(saveButton().disabled).toBe(true)
  fireEvent.click(modal.getByLabelText(/أؤكد قراءة الواقعة الضريبية/))
  expect(saveButton().disabled).toBe(false)
  fireEvent.click(saveButton())
  await waitFor(() => expect(S().clientAdvances).toHaveLength(1))
  expect(S().clientAdvances[0]).toMatchObject({ amountMinor: 11500, recoveredMinor: 0, tax: { percent: 15, netMinor: 10000, vatMinor: 1500, documentReference: 'VAT-ADV-1' } })
  expect(S().journal[0].lines.map(line => [line.accountCode, line.debit, line.credit])).toEqual([['1101', 11500, 0], ['2109', 0, 10000], ['2102', 0, 1500]])
  expect(lock.calls).toBe(1)
})

it('«لا — أساس مكتوب» يسجل التزاماً فقط بعد كتابة الأساس والتأكيد، ويرفض الإرسال بلا أساس', async () => {
  const modal = open()
  fireEvent.change(modal.getByLabelText('الواقعة الضريبية للدفعة'), { target: { value: 'none' } })
  fireEvent.change(modal.getByLabelText('قيمة الدفعة'), { target: { value: '100' } })
  fireEvent.click(modal.getByLabelText(/أؤكد قراءة الواقعة الضريبية/))
  expect(modal.getAllByRole('alert').map(node => node.textContent).join(' ')).toMatch(/أساس عدم استحقاق/)
  expect(saveButton().disabled).toBe(true)
  fireEvent.change(modal.getByLabelText('أساس عدم استحقاق الضريبة'), { target: { value: 'ضمان أداء — خطاب العميل 7' } })
  expect(saveButton().disabled).toBe(false)
  fireEvent.click(saveButton())
  await waitFor(() => expect(S().clientAdvances).toHaveLength(1))
  expect(S().clientAdvances[0].tax).toMatchObject({ percent: 0, vatMinor: 0, documentKind: 'none', basis: 'ضمان أداء — خطاب العميل 7' })
  expect(S().journal[0].lines).toHaveLength(2)
})

it('الدفعات السابقة تُعرض بواقعتها ورصيدها، والرد منها يتطلب الدليل والسبب والإشعار الدائن والإقرار ثم يُسجَّل كمستند مستقل', async () => {
  S().receiveClientAdvance({ projectId: S().projects[0].id, amountMinor: 11500, treasury: '1101', confirmed: true, taxFact: { percent: 15, inclusive: true, documentKind: 'advance_tax_invoice', documentReference: 'VAT-ADV-1', issuedDate: '2020-01-01', basis: '' } })
  const modal = open()
  const row = modal.getByText(/ضريبة عند القبض/).closest<HTMLElement>('[data-project-advance-row]')!
  expect(within(row).getByText(/ضريبة عند القبض/).textContent).toContain('فاتورة ضريبية للدفعة المقدمة VAT-ADV-1')
  expect(within(row).getByText(/مسترد .* · متاح/).textContent).toMatch(/متاح/)
  fireEvent.click(within(row).getByRole('button', { name: /رد من الدفعة/ }))
  fireEvent.change(modal.getByLabelText('مبلغ رد الدفعة'), { target: { value: '57.5' } })
  fireEvent.change(modal.getByLabelText('مرجع مستند رد الدفعة'), { target: { value: 'TRF-1' } })
  fireEvent.change(modal.getByLabelText('سبب رد الدفعة'), { target: { value: 'إنهاء التعاقد' } })
  const refundButton = () => within(row).getByRole('button', { name: 'تسجيل رد الدفعة' }) as HTMLButtonElement
  expect(refundButton().disabled).toBe(true)
  fireEvent.click(within(row).getByLabelText(/أؤكد وقوع الرد فعلاً/))
  expect(refundButton().disabled).toBe(true)
  fireEvent.change(modal.getByLabelText('مرجع الإشعار الدائن الضريبي'), { target: { value: 'CN-1' } })
  expect(refundButton().disabled).toBe(false)
  fireEvent.change(modal.getByLabelText('مبلغ رد الدفعة'), { target: { value: '580' } })
  fireEvent.click(refundButton())
  await waitFor(() => expect(within(row).getAllByRole('alert').map(node => node.textContent).join(' ')).toMatch(/أكبر من المتاح/))
  expect(S().clientAdvanceRefunds ?? []).toHaveLength(0)
  fireEvent.change(modal.getByLabelText('مبلغ رد الدفعة'), { target: { value: '57.5' } })
  fireEvent.click(refundButton())
  await waitFor(() => expect(S().clientAdvanceRefunds).toHaveLength(1))
  expect(S().clientAdvanceRefunds[0]).toMatchObject({ number: 'CAR-0001', amountMinor: 5750, netMinor: 5000, vatMinor: 750, taxNoticeReference: 'CN-1', evidenceReference: 'TRF-1', reason: 'إنهاء التعاقد' })
  expect(S().clientAdvances[0]).toMatchObject({ refundedMinor: 5750, refundedVatMinor: 750 })
  expect(S().journal.at(-1)!.lines.map(line => [line.accountCode, line.debit, line.credit])).toEqual([['2109', 5000, 0], ['2102', 750, 0], ['1101', 0, 5750]])
  await waitFor(() => expect(within(row).getByText(/رد CAR-0001/)).toBeTruthy())
})

it('السجل القديم بلا واقعة ضريبية يُعلَّم للمراجعة ولا يُعدَّل، وردّه بلا إشعار ضريبي', async () => {
  useRawDataStore.setState({ clientAdvances: [{ id: 1, projectId: S().projects[0].id, date: '2025-06-01', amountMinor: 1000, recoveredMinor: 0, journalEntryId: 1 }] })
  const modal = open()
  const row = modal.getByText(/سجل قديم بلا واقعة ضريبية موثقة/).closest<HTMLElement>('[data-project-advance-row]')!
  expect(within(row).getByText(/سجل قديم بلا واقعة ضريبية موثقة/).textContent).toMatch(/مراجعة: قد تستحق الضريبة عند القبض؛ لا يُعدَّل تلقائياً/)
  expect(modal.queryByLabelText('مرجع الإشعار الدائن الضريبي')).toBeNull()
  fireEvent.click(within(row).getByRole('button', { name: /رد من الدفعة/ }))
  expect(modal.queryByLabelText('مرجع الإشعار الدائن الضريبي')).toBeNull()
  fireEvent.change(modal.getByLabelText('مبلغ رد الدفعة'), { target: { value: '10' } })
  fireEvent.change(modal.getByLabelText('مرجع مستند رد الدفعة'), { target: { value: 'TRF-2' } })
  fireEvent.change(modal.getByLabelText('سبب رد الدفعة'), { target: { value: 'سبب' } })
  fireEvent.click(within(row).getByLabelText(/أؤكد وقوع الرد فعلاً/))
  fireEvent.click(within(row).getByRole('button', { name: 'تسجيل رد الدفعة' }))
  await waitFor(() => expect(S().clientAdvanceRefunds ?? []).toHaveLength(1))
  expect(S().clientAdvanceRefunds[0]).toMatchObject({ amountMinor: 1000, netMinor: 1000, vatMinor: 0, taxNoticeReference: null })
  expect('tax' in S().clientAdvances[0]).toBe(false)
})
