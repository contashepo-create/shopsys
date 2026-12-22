import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ProjectExtractCreditBox } from '../src/ui/contracting/ProjectExtractCreditBox.tsx'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const initial = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 5, 12))
  const setup = { ...app.setup, completed: true, countryCode: 'SA', activityId: 'contracting' as const, modules: ['contracting'] as never[], vatPercent: 15, allowNegativeTreasury: true }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({ ...initial, currentUserId: null, activeBranchId: null, branches: [], customers: [], projects: [], boqItems: [], projectExtracts: [], clientAdvances: [], journal: [], vouchers: [], clientSettlements: [], changeOrders: [], paymentTerminals: [], paymentTerminalTransactions: [], treasuries: [{ code: '1101', nameAr: 'الخزينة', kind: 'cash', isDefault: true }] })
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل', phone: '', creditLimitMinor: 0, notes: '' })
})
afterEach(() => { cleanup(); useRawDataStore.setState(initial); useAppStore.setState(app); vi.useRealTimers() })
const button = () => screen.getByRole('button', { name: /تنفيذ إشعار الكميات/ }) as HTMLButtonElement
function setupExtract(vatPercent = 15) {
  const p = S().addProject({ nameAr: 'مشروع', clientId: S().customers[0].id, clientName: 'عميل', contractValueMinor: 10000, retentionPercent: 0, startDate: '2025-01-01', notes: '' })
  const item = S().addBoqItem({ projectId: p.id, code: '1', descriptionAr: 'أعمال', unit: 'م', qty: 100, unitPriceMinor: 100 })
  return { p, item, extract: S().addProjectExtract({ projectId: p.id, description: 'أعمال', payment: 'credit', vatPercent, extractQtyLines: [{ boqItemId: item.id, cumulativeQty: 100 }] }) }
}
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

it('السعودية: إشعار يعكس ضريبة لا يُنفذ قبل مرجع الإشعار الضريبي، ويُمرر الدليل كما أُدخل (بلا اختلاق)', () => {
  const { item, extract } = setupExtract()
  const onSubmit = vi.fn()
  render(<ProjectExtractCreditBox extract={extract} currencySymbol="ر" fmt={String} hasRetentionRelease={false} hasDocumentationInvoice={false} requireCreditNoteEvidence onSubmit={onSubmit} />)
  fill('كمية الرد 1', '40'); fill('سبب الإشعار', 'رفض أعمال'); fireEvent.click(screen.getByText('على حساب العميل'))
  expect(screen.getByLabelText('مرجع الإشعار الضريبي')).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toContain('مرجع الإشعار الضريبي')
  expect(button().disabled).toBe(true)
  fireEvent.click(button())
  expect(onSubmit).not.toHaveBeenCalled()
  fill('مرجع الإشعار الضريبي', ' CN-12 '); fill('مرجع المستند الأصلي', 'INV-7')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(button().disabled).toBe(false)
  fireEvent.click(button())
  expect(onSubmit).toHaveBeenCalledTimes(1)
  expect(onSubmit.mock.calls[0][0]).toMatchObject({ amountMinor: 4600, mode: 'customer_credit', quantities: [{ boqItemId: item.id, qty: 40 }], evidence: { taxNoticeReference: 'CN-12', originalDocumentReference: 'INV-7', settlementReference: null } })
  expect(onSubmit.mock.calls[0][0].terminalRefund).toBeUndefined()
})

it('السعودية: الرد النقدي يشترط دليل تسوية، ومرجع رد الماكينة يُستخدم دليلاً حين يُترك حقل التسوية فارغاً', () => {
  const { extract } = setupExtract()
  const onSubmit = vi.fn()
  render(<ProjectExtractCreditBox extract={extract} currencySymbol="ر" fmt={String} hasRetentionRelease={false} hasDocumentationInvoice={false} requireCreditNoteEvidence terminalOriginal={{ transactionId: 'T-1', terminalName: 'ماكينة 1' }} onSubmit={onSubmit} />)
  fill('كمية الرد 1', '40'); fill('سبب الإشعار', 'رفض أعمال'); fill('مرجع الإشعار الضريبي', 'CN-13')
  expect(screen.getByRole('alert').textContent).toContain('دليل التسوية')
  expect(button().disabled).toBe(true)
  fill('مرجع رد الماكينة', 'REF-9')
  expect(button().disabled).toBe(false)
  fireEvent.click(button())
  expect(onSubmit.mock.calls[0][0]).toMatchObject({ mode: 'cash', evidence: { taxNoticeReference: 'CN-13', settlementReference: 'REF-9' }, terminalRefund: { originalTransactionId: 'T-1', providerReference: 'REF-9' } })
  fill('دليل التسوية', 'TRF-1')
  fireEvent.click(button())
  expect(onSubmit.mock.calls[1][0]).toMatchObject({ evidence: { taxNoticeReference: 'CN-13', settlementReference: 'TRF-1' } })
})

it('الرد النقدي من خزينة (بلا ماكينة) يشترط حوالة/شيكاً في السعودية', () => {
  const { extract } = setupExtract()
  const onSubmit = vi.fn()
  render(<ProjectExtractCreditBox extract={extract} currencySymbol="ر" fmt={String} hasRetentionRelease={false} hasDocumentationInvoice={false} requireCreditNoteEvidence onSubmit={onSubmit} />)
  fill('كمية الرد 1', '40'); fill('سبب الإشعار', 'رفض أعمال'); fill('مرجع الإشعار الضريبي', 'CN-14')
  expect(button().disabled).toBe(true)
  fill('دليل التسوية', 'شيك 3311')
  expect(button().disabled).toBe(false)
  fireEvent.click(button())
  expect(onSubmit.mock.calls[0][0]).toMatchObject({ mode: 'cash', treasury: '1101', evidence: { taxNoticeReference: 'CN-14', settlementReference: 'شيك 3311' } })
})

it('خارج السعودية: الحقول اختيارية، ولا يظهر حقل المرجع الضريبي لإشعار بلا ضريبة ولا يُرسل مرجع', () => {
  const setup = { ...app.setup, completed: true, countryCode: 'EG', activityId: 'contracting' as const, modules: ['contracting'] as never[], allowNegativeTreasury: true }
  useAppStore.setState({ setup, companySetup: setup })
  const { extract } = setupExtract(0)
  const onSubmit = vi.fn()
  render(<ProjectExtractCreditBox extract={extract} currencySymbol="ج" fmt={String} hasRetentionRelease={false} hasDocumentationInvoice={false} onSubmit={onSubmit} />)
  fill('كمية الرد 1', '40'); fill('سبب الإشعار', 'رفض أعمال'); fireEvent.click(screen.getByText('على حساب العميل'))
  expect(screen.queryByLabelText('مرجع الإشعار الضريبي')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(button().disabled).toBe(false)
  fireEvent.click(button())
  expect(onSubmit.mock.calls[0][0]).toMatchObject({ amountMinor: 4000, evidence: { taxNoticeReference: null, originalDocumentReference: null, settlementReference: null } })
})
