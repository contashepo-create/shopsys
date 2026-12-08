/**
 * واجهة نوع العقد وهامش الكميات وأمر التغيير بخطوة واحدة والحساب الختامي — 2026-12-07.
 * المسار العملي: الحصر يعرض الزيادة عن السقف مع زر ينشئ أمر التغيير ويعتمده ويوزّع
 * الكميات على الشريحة؛ المستخلص يحمّل كميات الحصر جاهزاً؛ بطاقة التقرير تعرض الحساب الختامي.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
vi.mock('../src/data/invoiceCommitLock.ts', () => ({ withInvoiceCommitLock: async (_refresh: unknown, commit: () => unknown) => commit() }))
vi.mock('../src/ui/print/printReceipt.ts', async (importOriginal) => ({ ...(await importOriginal() as object), printHtml: vi.fn() }))
import { printHtml } from '../src/ui/print/printReceipt.ts'
import { ProjectSurveysPage } from '../src/ui/pages/ProjectSurveysPage.tsx'
import { ProjectExtractsPage, ProjectsPage } from '../src/ui/pages/ContractingPages.tsx'
import { ContractingReportsPage } from '../src/ui/pages/ContractingReportsPage.tsx'
import { usePrintPreview } from '../src/ui/components/printPreviewStore.ts'
import { ExtractWizardWindowView } from '../src/ui/windows/ExtractWizardWindowView.tsx'
import { useWindowStore } from '../src/ui/windows/windowStore.ts'
import { renderSurveyHtml } from '../src/ui/print/printSurvey.ts'
import { ToastHost } from '../src/ui/components/ui.tsx'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
  const setup = { ...app.setup, completed: true, shopName: 'منشأة', countryCode: 'EG', activityId: 'contracting' as const, modules: ['contracting'] as never[], vatPercent: 0 }
  useAppStore.setState({ setup, companySetup: setup })
  useRawDataStore.setState({ ...original, branches: [], activeBranchId: null, currentUserId: null, customers: [], projects: [], boqItems: [], projectSurveys: [], projectExtracts: [], projectExtractDrafts: [], changeOrders: [], clientAdvances: [], journal: [], vouchers: [], sales: [], projectCosts: [], retentionReleases: [] })
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل', phone: '', creditLimitMinor: 0, notes: '' })
})
afterEach(() => { cleanup(); useRawDataStore.setState(original); useAppStore.setState(app); usePrintPreview.getState().closePreview() })
const addProject = (extra: Record<string, unknown> = {}) => {
  const p = S().addProject({ nameAr: 'مشروع', clientName: 'عميل', clientId: S().customers[0].id, contractValueMinor: 100_000, retentionPercent: 0, startDate: '2026-01-01', notes: '', ...extra })
  const b = S().addBoqItem({ projectId: p.id, code: '1', descriptionAr: 'دهانات', unit: 'م2', qty: 1000, unitPriceMinor: 100 })
  return { p, b }
}
const renderSurveys = () => render(<MemoryRouter initialEntries={['/contracting/surveys']}><Routes><Route path="/contracting/surveys" element={<ProjectSurveysPage />} /></Routes></MemoryRouter>)
const selectSurveyProject = () => fireEvent.change(screen.getByLabelText('مشروع الحصر'), { target: { value: String(S().projects[0].id) } })

describe('الحصر: الزيادة عن كمية العقد تُعرض بأمر تغيير بخطوة واحدة، وضمن الهامش تمرّ', () => {
  it('بلا هامش: 1200 على عقد 1000 تُظهر اللوح، والزر ينشئ ويعتمد الأمر ويوزّع 1000/200، ثم يُحفظ الحصر', async () => {
    addProject()
    renderSurveys(); selectSurveyProject()
    fireEvent.change(screen.getByLabelText('المنفذ للبند 1'), { target: { value: '1200' } })
    const panel = document.querySelector('[data-extract-quantity-excess="survey-excess"]')!
    expect(panel.textContent).toContain('زائد 200')
    expect(panel.textContent).toContain('200.00')
    fireEvent.click(within(panel as HTMLElement).getByText('إنشاء واعتماد أمر التغيير'))
    await waitFor(() => expect(S().changeOrders).toHaveLength(1), { timeout: 8000 })
    expect(S().changeOrders[0]).toMatchObject({ status: 'approved', amountMinor: 20_000 })
    const slice = S().boqItems.find((row) => row.quantityChange)!
    expect(slice).toMatchObject({ qty: 200, unitPriceMinor: 100 })
    await waitFor(() => expect((screen.getByLabelText('المنفذ للبند 1') as HTMLInputElement).value).toBe('1000'))
    expect((screen.getByLabelText('المنفذ للبند 1 / ' + S().changeOrders[0].number) as HTMLInputElement).value).toBe('200')
    expect(document.querySelector('[data-extract-quantity-excess="survey-excess"]')).toBeNull()
    fireEvent.click(screen.getByText('اعتماد وحفظ الحصر'))
    await waitFor(() => expect(S().projectSurveys).toHaveLength(1), { timeout: 8000 })
    expect(S().projectSurveys[0].lines.map((l) => l.cumulativeQty).sort((a, b) => a - b)).toEqual([200, 1000])
  })

  it('بهامش 15٪: 1100 تمرّ بلا لوح وتُعلَّم «ضمن الهامش»، و1200 تُظهر اللوح بذكر الهامش', async () => {
    addProject({ contractType: 'unit_rate', quantityTolerancePercent: 15 })
    renderSurveys(); selectSurveyProject()
    fireEvent.change(screen.getByLabelText('المنفذ للبند 1'), { target: { value: '1100' } })
    expect(document.querySelector('[data-extract-quantity-excess="survey-excess"]')).toBeNull()
    expect(screen.getByText(/زائد 100 \(ضمن الهامش\)/)).toBeTruthy()
    fireEvent.click(screen.getByText('اعتماد وحفظ الحصر'))
    await waitFor(() => expect(S().projectSurveys[0].lines[0].cumulativeQty).toBe(1100), { timeout: 8000 })
    fireEvent.change(screen.getByLabelText('المنفذ للبند 1'), { target: { value: '1200' } })
    expect(document.querySelector('[data-extract-quantity-excess="survey-excess"]')!.textContent).toContain('مع الهامش 15٪')
  })
})

describe('المستخلص: يحمّل كميات الحصر جاهزة، والزيادة عن السقف تُعرض بأمر بخطوة واحدة', () => {
  const renderExtracts = () => render(<MemoryRouter initialEntries={['/contracting/extracts']}><Routes><Route path="/contracting/extracts" element={<ProjectExtractsPage />} /></Routes></MemoryRouter>)
  it('يفتح بالمشروع الوحيد وعبارة جاهزة وكميات الحصر، ثم أمر التغيير يوزّع الكميات ويعتمد المستخلص', async () => {
    const { p, b } = addProject()
    S().addProjectExtract({ projectId: p.id, description: 'سابق', payment: 'credit', vatPercent: 0, extractQtyLines: [{ boqItemId: b.id, cumulativeQty: 800 }] })
    S().saveProjectSurvey({ projectId: p.id, lines: [{ boqItemId: b.id, cumulativeQty: 1200 }], expectedRevision: 0, reason: '', isFinal: false })
    renderExtracts()
    fireEvent.click(document.querySelector('[data-open-extract-modal]')!)
    await waitFor(() => expect(document.querySelector('[data-project-extract-modal]')).toBeTruthy())
    expect((screen.getByLabelText('كمية البند 1') as HTMLInputElement).value).toBe('1200')
    expect((screen.getByPlaceholderText('مستخلص أعمال جارية…') as HTMLInputElement).value).toContain('مستخلص رقم #2')
    const panel = document.querySelector('[data-extract-quantity-excess]')!
    expect(panel.textContent).toContain('زائد 200')
    fireEvent.click(within(panel as HTMLElement).getByText('إنشاء واعتماد أمر التغيير'))
    await waitFor(() => expect(S().changeOrders).toHaveLength(1), { timeout: 8000 })
    expect(S().changeOrders[0].status).toBe('approved')
    await waitFor(() => expect((screen.getByLabelText('كمية البند 1') as HTMLInputElement).value).toBe('1000'))
    expect(document.querySelector('[data-extract-quantity-excess]')).toBeNull()
    fireEvent.click(screen.getByText('اعتماد المستخلص وإصدار الفاتورة'))
    await waitFor(() => expect(S().projectExtracts).toHaveLength(2), { timeout: 8000 })
    expect(S().projectExtracts[1].totals.grossMinor).toBe(40_000)
  })
})

describe('نموذج المشروع وبطاقة التقرير', () => {
  it('نموذج الإنشاء يعرض نوع العقد والهامش، والمقطوعية تُعطّل الهامش', async () => {
    render(<MemoryRouter><ProjectsPage /></MemoryRouter>)
    fireEvent.click(screen.getByText('مشروع جديد'))
    await waitFor(() => expect(screen.getByLabelText('نوع العقد')).toBeTruthy())
    const tol = screen.getByLabelText('هامش تجاوز الكميات') as HTMLInputElement
    expect(tol.disabled).toBe(false)
    fireEvent.change(screen.getByLabelText('نوع العقد'), { target: { value: 'lump_sum' } })
    expect((screen.getByLabelText('هامش تجاوز الكميات') as HTMLInputElement).disabled).toBe(true)
  })

  it('بطاقة المشروع تعرض الحساب الختامي: غير المنفَّذ وحالته، وفي الطباعة', async () => {
    const { p, b } = addProject()
    S().addProjectExtract({ projectId: p.id, description: 'أول', payment: 'credit', vatPercent: 0, extractQtyLines: [{ boqItemId: b.id, cumulativeQty: 800 }] })
    render(<MemoryRouter><ContractingReportsPage /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'مشروع بعينه' }))
    const picker = screen.getByLabelText('بحث المشروع')
    fireEvent.change(picker, { target: { value: 'مشروع' } })
    fireEvent.keyDown(picker, { key: 'ArrowDown' })
    fireEvent.keyDown(picker, { key: 'Enter' })
    await waitFor(() => expect(document.querySelector('[data-project-final-account]')).toBeTruthy())
    const block = document.querySelector('[data-project-final-account]')!
    expect(block.getAttribute('data-status')).toBe('under_executed')
    expect(block.textContent).toContain('منفَّذ دون العقد الفعلي')
    expect(block.textContent).toContain('200.00')
    fireEvent.click(document.querySelector('[data-print="project-card"]')!)
    const html = String(vi.mocked(printHtml).mock.calls.at(-1)?.[0])
    expect(html).toContain('الحساب الختامي')
    expect(html).toContain('غير المنفَّذ')
  })
})

describe('مراجعات 1.0.74 السبع (1.0.78)', () => {
  it('(أ) بهامش 15٪: 1200 على 1000 ⇒ أمر التغيير يغطي كامل الزائد 200 (لا الزائد عن السقف 50 فقط) والأصل يكتمل والشريحة تأخذ 200', async () => {
    addProject({ contractType: 'unit_rate', quantityTolerancePercent: 15 })
    renderSurveys(); selectSurveyProject()
    fireEvent.change(screen.getByLabelText('المنفذ للبند 1'), { target: { value: '1200' } })
    const panel = document.querySelector('[data-extract-quantity-excess="survey-excess"]')!
    expect(panel.textContent).toContain('زائد 200')
    expect(panel.textContent).toContain('بكامل الزائد عن كمية العقد')
    fireEvent.click(within(panel as HTMLElement).getByText('إنشاء واعتماد أمر التغيير'))
    await waitFor(() => expect(S().changeOrders).toHaveLength(1), { timeout: 8000 })
    expect(S().changeOrders[0]).toMatchObject({ status: 'approved', amountMinor: 20_000 })
    const slice = S().boqItems.find((row) => row.quantityChange)!
    expect(slice).toMatchObject({ qty: 200, unitPriceMinor: 100 })
    await waitFor(() => expect((screen.getByLabelText('المنفذ للبند 1') as HTMLInputElement).value).toBe('1000'))
    expect((screen.getByLabelText('المنفذ للبند 1 / ' + S().changeOrders[0].number) as HTMLInputElement).value).toBe('200')
    fireEvent.click(screen.getByText('اعتماد وحفظ الحصر'))
    await waitFor(() => expect(S().projectSurveys).toHaveLength(1), { timeout: 8000 })
    expect(S().projectSurveys[0].lines.map((l) => l.cumulativeQty).reduce((a, b) => a + b, 0)).toBe(1200)
  })

  it('(هـ) المعالج السريع يطبّق هامش تجاوز الكميات: 1150 على 1000 بهامش 15٪ تُرحّل 115,000', async () => {
    addProject({ contractType: 'unit_rate', quantityTolerancePercent: 15 })
    const view = render(<MemoryRouter><ExtractWizardWindowView /><ToastHost /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText('مشروع المستخلص'), { target: { value: String(S().projects[0].id) } })
    fireEvent.click(screen.getByRole('button', { name: /التالي/ }))
    fireEvent.click(document.querySelector('[data-wizard-mode="quantity"]')!)
    // فوق الهامش: 1200 يُرفض برسالة السقف بذكر الهامش (المعالج لا ينشئ أوامر تغيير)؛ وضمنه: 1150 يمرّ بلا خطأ
    fireEvent.change(screen.getByLabelText('كمية البند 1'), { target: { value: '1200' } })
    expect(screen.getByRole('alert').textContent).toContain('مع هامش 15٪')
    fireEvent.change(screen.getByLabelText('كمية البند 1'), { target: { value: '1150' } })
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /التالي/ }))
    fireEvent.click(view.container.querySelector('[data-wizard-post]')!)
    await waitFor(() => expect(S().projectExtracts).toHaveLength(1), { timeout: 8000 })
    expect(S().projectExtracts[0].totals.grossMinor).toBe(115_000)
  })

  it('(و) كشف الحصر: «المتبقي من العقد» لا يظهر سالبًا حين يتجاوز المحصور العقد ضمن الهامش', () => {
    const { p, b } = addProject({ contractType: 'unit_rate', quantityTolerancePercent: 15 })
    S().saveProjectSurvey({ projectId: p.id, lines: [{ boqItemId: b.id, cumulativeQty: 1150 }], expectedRevision: 0, reason: '', isFinal: false })
    const html = renderSurveyHtml({ shopName: 'منشأة', project: p, survey: S().projectSurveys[0], items: S().boqItems, history: S().projectExtracts, fmt: String, currency: 'ج.م' })
    expect(html).toContain('0 (زائد 150)')
    expect(html).not.toContain('-150')
    S().saveProjectSurvey({ projectId: p.id, lines: [{ boqItemId: b.id, cumulativeQty: 900 }], expectedRevision: 1, reason: 'تصحيح', isFinal: false })
    const html2 = renderSurveyHtml({ shopName: 'منشأة', project: p, survey: S().projectSurveys[0], items: S().boqItems, history: S().projectExtracts, fmt: String, currency: 'ج.م' })
    expect(html2).toContain('<td>100</td>')
  })

  it('(ز) زر الفاتورة الضريبية (توثيق) من مراجعة المستخلص يفتح نافذة فاتورة مربوطة بالمستخلص', async () => {
    const { p } = addProject()
    const ex = S().addProjectExtract({ projectId: p.id, description: 'أول', payment: 'credit', vatPercent: 0, grossMinor: 1000 })
    render(<MemoryRouter><ProjectExtractsPage /><ToastHost /></MemoryRouter>)
    fireEvent.click(document.querySelector('[data-extract-review]')!)
    await waitFor(() => expect(document.querySelector('[data-extract-tax-invoice]')).toBeTruthy())
    fireEvent.click(document.querySelector('[data-extract-tax-invoice]')!)
    const win = useWindowStore.getState().windows.at(-1)!
    expect(win.kind).toBe('sales-invoice')
    expect(win.props).toEqual({ prefill: { projectId: p.id, projectBilling: 'documentation', docExtractIds: [ex.id], notes: `أعمال مستخلص ${ex.extractNumber}` } })
    expect(S().journal).toHaveLength(1) // فتح النافذة لا يُرحّل شيئًا
  })
})
