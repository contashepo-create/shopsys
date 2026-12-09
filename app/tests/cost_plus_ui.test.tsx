/**
 * واجهة عقد «تكلفة + هامش» — 2026-12-07 (البند 2).
 * المسار العملي: اختيار النوع يُظهر لوحة هوامش الفئات والسقف في نموذجي الإنشاء والتعديل؛
 * صفحة المستخلصات لمشروع cost_plus تعرض لوحة التكلفة + هامش بدل المبلغ/BOQ وتُصدر المستخلص
 * من التكاليف المؤهلة؛ نافذة المشروع ومصفوفة المصروفات تحملان علم «غير قابل للفوترة»؛
 * الطباعة تعرض جدول الفئات؛ بطاقة التقرير تعرض صفوف العقد؛ المعالج السريع يستثني هذه العقود.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
vi.mock('../src/data/invoiceCommitLock.ts', () => ({ withInvoiceCommitLock: async (_refresh: unknown, commit: () => unknown) => commit() }))
vi.mock('../src/ui/print/printReceipt.ts', async (importOriginal) => ({ ...(await importOriginal() as object), printHtml: vi.fn() }))
import { printHtml } from '../src/ui/print/printReceipt.ts'
import { ProjectExtractsPage, ProjectExpensesPage, ProjectsPage } from '../src/ui/pages/ContractingPages.tsx'
import { ContractingReportsPage } from '../src/ui/pages/ContractingReportsPage.tsx'
import { ExtractWizardWindowView } from '../src/ui/windows/ExtractWizardWindowView.tsx'
import { ToastHost } from '../src/ui/components/ui.tsx'
import { usePrintPreview } from '../src/ui/components/printPreviewStore.ts'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
  const setup = { ...app.setup, completed: true, shopName: 'منشأة', countryCode: 'EG', activityId: 'contracting' as const, modules: ['contracting', 'purchases'] as never[], vatPercent: 0 }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [], approvals: { ...app.approvals, enabled: false } })
  useRawDataStore.setState({ ...original, branches: [], activeBranchId: null, currentUserId: null, customers: [], suppliers: [], projects: [], boqItems: [], projectSurveys: [], projectExtracts: [], projectExtractDrafts: [], projectCosts: [], projectBudgets: [], changeOrders: [], clientAdvances: [], journal: [], vouchers: [], sales: [], retentionReleases: [] })
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل', phone: '', creditLimitMinor: 0, notes: '' })
  S().addSupplier({ ...EMPTY_EXTENDED, nameAr: 'مورد', phone: '', notes: '' })
})
afterEach(() => { cleanup(); useRawDataStore.setState(original); useAppStore.setState(app); usePrintPreview.getState().closePreview() })

const addCostPlusProject = (extra: Record<string, unknown> = {}) => S().addProject({
  nameAr: 'مشروع تكلفة', clientName: 'عميل', clientId: S().customers[0].id, contractValueMinor: 500_000, retentionPercent: 0, startDate: '2026-01-01', notes: '',
  contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { materials: 10, labor: 20 }, costPlusCeilingMinor: null, ...extra,
})
const addCost = (projectId: number, amountMinor: number, kind: 'materials' | 'labor' | 'equipment' = 'materials', description = 'حديد') =>
  S().addProjectCost({ projectId, kind, amountMinor, payment: 'credit', supplierId: S().suppliers[0].id, description, date: '2026-10-05' })
const q = (sel: string) => document.querySelector(sel) as HTMLElement | null

describe('نموذج المشروع: لوحة هوامش الفئات والسقف', () => {
  it('الإنشاء: اختيار cost_plus يُظهر اللوحة ويعطّل هامش الكميات، وتُحفظ الهوامش والسقف كما أُدخلت', async () => {
    render(<MemoryRouter><ProjectsPage /><ToastHost /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: /مشروع جديد/ }))
    await waitFor(() => expect(screen.getByLabelText('نوع العقد')).toBeTruthy())
    expect(q('[data-project-cost-plus-panel]')).toBeNull()
    expect((screen.getByLabelText('هامش تجاوز الكميات') as HTMLInputElement).disabled).toBe(false)
    fireEvent.change(screen.getByLabelText('نوع العقد'), { target: { value: 'cost_plus' } })
    const panel = q('[data-project-cost-plus-panel][data-project-cost-plus-anchor="project"]')!
    expect(panel).toBeTruthy()
    expect(panel.textContent).toContain('المستخلص = تكاليف المشروع المؤهلة')
    expect((screen.getByLabelText('هامش تجاوز الكميات') as HTMLInputElement).disabled).toBe(true)
    expect(within(panel).getByLabelText('هامش مواد وخامات')).toBeTruthy()
    fireEvent.change(within(panel).getByLabelText('هامش مواد وخامات'), { target: { value: '10' } })
    fireEvent.change(within(panel).getByLabelText('هامش عمالة'), { target: { value: '20' } })
    fireEvent.change(within(panel).getByLabelText('هامش معدات'), { target: { value: '200' } })
    fireEvent.change(within(panel).getByLabelText('سقف عقد التكلفة + هامش'), { target: { value: '3000' } })
    fireEvent.click(screen.getByText('قيمة إجمالية'))
    fireEvent.change(document.getElementById('project-contract-value')!, { target: { value: '5000' } })
    fireEvent.change(screen.getByPlaceholderText('فيلا الشيخ زايد…'), { target: { value: 'مشروع تكلفة + هامش' } })
    fireEvent.change(screen.getByLabelText('اسم العميل'), { target: { value: 'عميل' } })
    fireEvent.click(screen.getByRole('button', { name: /حفظ وترحيل/ }))
    await waitFor(() => expect(S().projects).toHaveLength(1), { timeout: 8000 })
    expect(S().projects[0]).toMatchObject({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { materials: 10, labor: 20, equipment: 200 }, costPlusCeilingMinor: 300_000, contractValueMinor: 500_000 })
    expect(S().boqItems).toHaveLength(0)
  })

  it('التعديل: اللوحة تُعرض بقيم المشروع وتُحفظ، وبعد أول مستخلص تُقفل', async () => {
    const p = addCostPlusProject()
    const view = render(<MemoryRouter><ProjectsPage /><ToastHost /></MemoryRouter>)
    fireEvent.click(view.container.querySelector('[data-project-edit]')!)
    await waitFor(() => expect(q('[data-project-cost-plus-panel][data-project-cost-plus-anchor="project-edit"]')).toBeTruthy())
    const panel = q('[data-project-cost-plus-panel][data-project-cost-plus-anchor="project-edit"]')!
    expect((within(panel).getByLabelText('هامش مواد وخامات') as HTMLInputElement).value).toBe('10')
    expect((within(panel).getByLabelText('هامش عمالة') as HTMLInputElement).value).toBe('20')
    expect((within(panel).getByLabelText('سقف عقد التكلفة + هامش') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('هامش تجاوز الكميات') as HTMLInputElement).disabled).toBe(true)
    fireEvent.change(within(panel).getByLabelText('هامش مواد وخامات'), { target: { value: '15' } })
    fireEvent.change(within(panel).getByLabelText('سقف عقد التكلفة + هامش'), { target: { value: '1200.5' } })
    fireEvent.click(q('[data-project-edit-save]')!)
    await waitFor(() => expect(S().projects[0].costPlusMargins).toEqual({ materials: 15, labor: 20 }), { timeout: 8000 })
    expect(S().projects[0].costPlusCeilingMinor).toBe(120_050)
    // بعد مستخلص: تعديل الهامش مرفوض برسالة واضحة ويُترك المشروع كما هو
    addCost(p.id, 100_000)
    S().addProjectExtract({ projectId: p.id, description: 'مستخلص', payment: 'credit', vatPercent: 0, costPlus: true })
    cleanup()
    const again = render(<MemoryRouter><ProjectsPage /><ToastHost /></MemoryRouter>)
    fireEvent.click(again.container.querySelector('[data-project-edit]')!)
    await waitFor(() => expect(q('[data-project-cost-plus-panel][data-project-cost-plus-anchor="project-edit"]')).toBeTruthy())
    // أساس الفوترة مقفل بعد أول مستخلص: الحقول معطّلة والمستودع يرفض أي تجاوز
    const lockedPanel = q('[data-project-cost-plus-panel]')!
    expect((within(lockedPanel).getByLabelText('هامش مواد وخامات') as HTMLInputElement).disabled).toBe(true)
    expect((within(lockedPanel).getByLabelText('سقف عقد التكلفة + هامش') as HTMLInputElement).disabled).toBe(true)
    expect(() => S().updateProject(p.id, { costPlusMargins: { materials: 25, labor: 20 } })).toThrow(/لا يتغير نوع العقد ولا هوامش/)
    expect(S().projects[0].costPlusMargins).toEqual({ materials: 15, labor: 20 })
  })
})

describe('صفحة المستخلصات: مستخلص التكلفة + هامش', () => {
  const renderExtracts = () => render(<MemoryRouter initialEntries={['/contracting/extracts']}><ProjectExtractsPage /><ToastHost /></MemoryRouter>)

  it('مشروع cost_plus يفتح اللوحة بدل المبلغ وBOQ، والاعتماد يُرحّل من التكاليف المؤهلة ويعرض شارة الفئات', async () => {
    const p = addCostPlusProject()
    addCost(p.id, 100_000, 'materials')
    addCost(p.id, 50_000, 'labor', 'نجارون')
    const view = renderExtracts()
    fireEvent.click(view.container.querySelector('[data-open-extract-modal]')!)
    await waitFor(() => expect(q('[data-project-extract-modal]')).toBeTruthy())
    await waitFor(() => expect(q('[data-extract-cost-plus]')).toBeTruthy())
    expect(q('[data-extract-gross-input]')).toBeNull()
    expect(q('[data-project-boq]')).toBeNull()
    const panel = q('[data-extract-cost-plus]')!
    expect(panel.getAttribute('data-extract-cost-plus-as-of')).toBeTruthy()
    expect(panel.textContent).toContain('يُحسب من تكاليف المشروع المؤهلة')
    const materials = q('[data-extract-cost-plus-row="materials"]')!
    expect(materials.textContent).toContain('1,000.00')
    expect(materials.textContent).toContain('10٪')
    expect(materials.textContent).toContain('100.00')
    expect(materials.textContent).toContain('1,100.00')
    expect(q('[data-extract-cost-plus-row="labor"]')!.textContent).toContain('600.00')
    expect(q('[data-extract-cost-plus-total]')!.textContent).toContain('1,500.00')
    expect(q('[data-extract-cost-plus-cumulative]')!.textContent).toContain('1,700.00')
    expect(q('[data-extract-cost-plus-prior]')!.textContent).toContain('0.00')
    expect(q('[data-extract-cost-plus-current]')!.textContent).toContain('1,700.00')
    expect(q('[data-extract-cost-plus-nothing]')).toBeNull()
    expect(q('[data-extract-cost-plus-progress]')!.textContent).toContain('غير محددة')
    expect(q('[data-extract-cost-plus-banner]')!.textContent).toContain('بلا سقف')
    fireEvent.click(q('[data-save-project-extract]')!)
    await waitFor(() => expect(S().projectExtracts).toHaveLength(1), { timeout: 8000 })
    const ex = S().projectExtracts[0]
    expect(ex.totals.grossMinor).toBe(170_000)
    expect(ex.costPlus).toMatchObject({ version: 1, eligibleMinor: 150_000, markupMinor: 20_000, billableMinor: 170_000, currentMinor: 170_000 })
    expect(ex.lines).toBeUndefined()
    expect(S().journal.find((row) => row.id === ex.journalEntryId)?.lines.find((l) => l.accountCode === '4107')?.credit).toBe(170_000)
    await waitFor(() => expect(q('[data-extract-list-cost-plus]')).toBeTruthy())
    expect(q('[data-extract-list-cost-plus]')!.textContent).toContain('2 فئات تكلفة + هامش')
  })

  it('بلا تكاليف جديدة: اللوحة تشرح السبب والاعتماد مرفوض ولا يُنشأ مستخلص', async () => {
    addCostPlusProject()
    const view = renderExtracts()
    fireEvent.click(view.container.querySelector('[data-open-extract-modal]')!)
    await waitFor(() => expect(q('[data-extract-cost-plus-nothing]')).toBeTruthy())
    expect(q('[data-extract-cost-plus-nothing]')!.textContent).toContain('لا تكاليف مؤهلة جديدة')
    fireEvent.click(q('[data-save-project-extract]')!)
    await waitFor(() => expect(screen.getByText(/لا تكاليف مؤهلة جديدة/)).toBeTruthy(), { timeout: 8000 })
    expect(S().projectExtracts).toHaveLength(0)
  })

  it('تعديل مستخلص cost_plus يُعيد احتسابه (يستثني نفسه من السابق) ويحفظ القيمة الجديدة؛ والطباعة تعرض جدول الفئات', async () => {
    const p = addCostPlusProject({ costPlusCeilingMinor: 130_000 })
    addCost(p.id, 100_000, 'materials')
    S().addProjectExtract({ projectId: p.id, description: 'أول', payment: 'credit', vatPercent: 0, costPlus: true })
    expect(S().projectExtracts[0].totals.grossMinor).toBe(110_000)
    addCost(p.id, 50_000, 'materials', 'أسمنت')
    const view = renderExtracts()
    fireEvent.click(view.container.querySelector('[data-extract-edit]')!)
    await waitFor(() => expect(q('[data-extract-cost-plus]')).toBeTruthy())
    expect(q('[data-extract-cost-plus-prior]')!.textContent).toContain('0.00')
    expect(q('[data-extract-cost-plus-cap]')!.textContent).toContain('1,300.00')
    expect(q('[data-extract-cost-plus-cap]')!.textContent).toContain('خفّض التراكمي')
    expect(q('[data-extract-cost-plus-current]')!.textContent).toContain('1,300.00')
    expect((q('[data-save-project-extract]') as HTMLButtonElement).disabled).toBe(true) // سبب التعديل إلزامي
    fireEvent.change(q('[data-extract-edit-reason]')!, { target: { value: 'تكلفة أسمنت فاتت الاستخلص' } })
    fireEvent.click(q('[data-save-project-extract]')!)
    await waitFor(() => expect(S().projectExtracts[0].totals.grossMinor).toBe(130_000), { timeout: 8000 })
    expect(S().projectExtracts[0].costPlus).toMatchObject({ capAppliedMinor: 35_000, priorClaimedMinor: 0, currentMinor: 130_000 })
    expect(S().projectExtracts[0].costPlus?.costIds).toHaveLength(2)
    await waitFor(() => expect(q('[data-extract-review]')).toBeTruthy())
    fireEvent.click(q('[data-extract-review]')!)
    await waitFor(() => expect(q('[data-extract-view-cost-plus]')).toBeTruthy())
    expect(q('[data-extract-view-cost-plus]')!.textContent).toContain('1,300.00')
    expect(q('[data-extract-view-cost-plus]')!.textContent).toContain('سقف 1,300.00')
    fireEvent.click(screen.getByRole('button', { name: /طباعة المستخلص/ }))
    const html = usePrintPreview.getState().handle?.html ?? ''
    expect(html).toContain('بنود التكلفة المستخلصة')
    expect(html).toContain('مواد وخامات')
    expect(html).toContain('1,300.00')
    expect(html).toContain('بعد السقف')
    expect(html).toContain('350.00')
    expect(html).toContain('سقف تعاقدي')
    expect(html).not.toContain('NaN')
    expect(html).not.toContain('undefined')
  })

  it('مشروع قياسي يبقى بمساره: لا لوحة cost_plus ولا علم costPlus', async () => {
    const p = S().addProject({ nameAr: 'قياسي', clientName: 'عميل', clientId: S().customers[0].id, contractValueMinor: 100_000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
    const view = renderExtracts()
    fireEvent.click(view.container.querySelector('[data-open-extract-modal]')!)
    await waitFor(() => expect(q('[data-project-extract-modal]')).toBeTruthy())
    expect(q('[data-extract-cost-plus]')).toBeNull()
    expect(q('[data-extract-gross-input]')).toBeTruthy()
    fireEvent.change(q('[data-extract-gross-input]')!, { target: { value: '1000' } })
    fireEvent.click(q('[data-save-project-extract]')!)
    await waitFor(() => expect(S().projectExtracts).toHaveLength(1), { timeout: 8000 })
    expect(S().projectExtracts[0]).toMatchObject({ projectId: p.id })
    expect(S().projectExtracts[0].costPlus).toBeUndefined()
  })
})

describe('نافذة المشروع ومصفوفة المصروفات: علم «غير قابل للفوترة»', () => {
  it('البطاقة تعرض الهوامش والملخص وتقلب العلم، ويُقفل بعد دخول البند في مستخلص', async () => {
    const p = addCostPlusProject({ costPlusCeilingMinor: 250_000 })
    const c1 = addCost(p.id, 100_000, 'materials')
    const c2 = addCost(p.id, 50_000, 'labor')
    render(<MemoryRouter><ProjectsPage /><ToastHost /></MemoryRouter>)
    fireEvent.click(screen.getByTitle('التفاصيل والقيود'))
    await waitFor(() => expect(q('[data-project-cost-plus-card]')).toBeTruthy())
    const card = q('[data-project-cost-plus-card]')!
    expect(card.textContent).toContain('مواد وخامات 10٪')
    expect(card.textContent).toContain('عمالة 20٪')
    expect(card.textContent).toContain('سقف 2,500.00')
    expect(q('[data-project-cost-plus-summary]')!.textContent).toContain('1,500.00')
    const toggle = (id: number) => q(`[data-project-cost-non-billable="${id}"]`) as HTMLButtonElement
    expect(toggle(c2.id).textContent).toContain('قابل للفوترة')
    fireEvent.click(toggle(c2.id))
    await waitFor(() => expect(S().projectCosts.find((c) => c.id === c2.id)?.nonBillable).toBe(true))
    expect(toggle(c2.id).textContent).toContain('غير قابل للفوترة')
    fireEvent.click(toggle(c2.id))
    await waitFor(() => expect(S().projectCosts.find((c) => c.id === c2.id)?.nonBillable).toBeUndefined())
    S().addProjectExtract({ projectId: p.id, description: 'مستخلص', payment: 'credit', vatPercent: 0, costPlus: true })
    await waitFor(() => expect((q(`[data-project-cost-non-billable="${c1.id}"]`) as HTMLButtonElement).disabled).toBe(true))
    expect(S().projectExtracts[0].totals.grossMinor).toBe(170_000)
  })

  it('مصفوفة المصروفات: الزر يظهر لبنود مشروع cost_plus فقط ويبدّل العلم', async () => {
    const p = addCostPlusProject()
    const std = S().addProject({ nameAr: 'قياسي', clientName: 'عميل', clientId: S().customers[0].id, contractValueMinor: 100_000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
    const c1 = addCost(p.id, 100_000, 'materials')
    addCost(std.id, 100_000, 'materials')
    render(<MemoryRouter><ProjectExpensesPage /><ToastHost /></MemoryRouter>)
    await waitFor(() => expect(q(`[data-project-expense-non-billable="${c1.id}"]`)).toBeTruthy())
    expect(document.querySelectorAll('[data-project-expense-non-billable]')).toHaveLength(1)
    fireEvent.click(q(`[data-project-expense-non-billable="${c1.id}"]`)!)
    await waitFor(() => expect(S().projectCosts.find((c) => c.id === c1.id)?.nonBillable).toBe(true))
    expect(q(`[data-project-expense-non-billable="${c1.id}"]`)!.textContent).toContain('غير قابل للفوترة')
  })
})

describe('التقارير والمعالج السريع', () => {
  it('بطاقة تقرير المشروع تعرض صفوف عقد التكلفة + هامش على الشاشة وفي الطباعة، ومركز العقد بتكلفة-إلى-تكلفة', async () => {
    const p = addCostPlusProject({ revenueRecognition: 'over_time', revenueRecognitionEvidence: 'بند 3 — عقد تكلفة + هامش' })
    addCost(p.id, 100_000, 'materials')
    S().addProjectExtract({ projectId: p.id, description: 'مستخلص', payment: 'credit', vatPercent: 0, costPlus: true })
    render(<MemoryRouter><ContractingReportsPage /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: 'مشروع بعينه' }))
    const picker = screen.getByLabelText('بحث المشروع')
    fireEvent.change(picker, { target: { value: 'تكلفة' } })
    fireEvent.keyDown(picker, { key: 'ArrowDown' })
    fireEvent.keyDown(picker, { key: 'Enter' })
    await waitFor(() => expect(q('[data-project-cost-plus-report]')).toBeTruthy())
    const block = q('[data-project-cost-plus-report]')!
    expect(block.textContent).toContain('هوامش فئات التكلفة')
    expect(block.textContent).toContain('مواد وخامات 10٪ · عمالة 20٪ · معدات 0٪ · مقاول باطن 0٪ · أخرى 0٪')
    expect(block.textContent).toContain('1,000.00')
    expect(block.textContent).toContain('المستحق التراكمي قبل السقف')
    expect(block.textContent).toContain('المستخلصات السابقة الصافية')
    expect(q('[data-project-contract-position]')!.textContent).toContain('التكلفة-إلى-التكلفة')
    expect(q('[data-project-contract-position]')!.textContent).toContain('المعترف به: 1,100.00')
    fireEvent.click(q('[data-print="project-card"]')!)
    const html = String(vi.mocked(printHtml).mock.calls.at(-1)?.[0])
    expect(html).toContain('نوع العقد')
    expect(html).toContain('تكلفة + هامش (Cost-Plus)')
    expect(html).toContain('هوامش فئات التكلفة')
    expect(html).toContain('المستحق الحالي غير المستخلص')
    expect(html).not.toContain('undefined')
  })

  it('المعالج السريع يستثني عقود cost_plus من قائمة المشاريع ويشرح السبب', () => {
    addCostPlusProject()
    S().addProject({ nameAr: 'قياسي', clientName: 'عميل', clientId: S().customers[0].id, contractValueMinor: 100_000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
    render(<MemoryRouter><ExtractWizardWindowView /><ToastHost /></MemoryRouter>)
    const select = screen.getByLabelText('مشروع المستخلص') as HTMLSelectElement
    const options = Array.from(select.querySelectorAll('option')).map((o) => o.textContent ?? '')
    expect(options.some((o) => o.includes('تكلفة'))).toBe(false)
    expect(options.some((o) => o.includes('قياسي'))).toBe(true)
  })
})

describe('أمر السقف من نافذة المشروع (1.0.79)', () => {
  it('البطاقة: «أمر تغيير لرفع السقف» يفتح نوع «سقف»، والمسودة لا تُطبَّق، والاعتماد يحدّث السقف في البطاقة', async () => {
    const p = addCostPlusProject({ costPlusCeilingMinor: 120_000 })
    addCost(p.id, 150_000, 'materials')
    S().addProjectExtract({ projectId: p.id, description: 'مستخلص', payment: 'credit', vatPercent: 0, costPlus: true })
    expect(S().projectExtracts[0].totals.grossMinor).toBe(120_000)
    render(<MemoryRouter><ProjectsPage /><ToastHost /></MemoryRouter>)
    fireEvent.click(screen.getByTitle('التفاصيل والقيود'))
    await waitFor(() => expect(q('[data-project-cost-plus-ceiling-raise]')).toBeTruthy())
    expect(q('[data-project-cost-plus-margins]')!.textContent).toContain('سقف 1,200.00')
    fireEvent.click(q('[data-project-cost-plus-ceiling-raise]')!)
    await waitFor(() => expect(screen.getByLabelText('السقف الجديد')).toBeTruthy())
    expect((screen.getByLabelText('نوع أمر التغيير') as HTMLSelectElement).value).toBe('ceiling')
    expect(q('[data-co-ceiling-current]')!.textContent).toContain('السقف الحالي: 1,200.00')
    expect(q('[data-co-ceiling-current]')!.textContent).toContain('المستخلصات التراكمية: 1,200.00')
    fireEvent.change(screen.getByLabelText('السقف الجديد'), { target: { value: '2000' } })
    fireEvent.click(screen.getByRole('button', { name: /إنشاء أمر السقف/ }))
    await waitFor(() => expect(S().changeOrders.length).toBe(1))
    expect(S().changeOrders[0]).toMatchObject({ amountMinor: 0, status: 'draft', ceilingChange: { fromMinor: 120_000, toMinor: 200_000 } })
    expect(S().projects[0].costPlusCeilingMinor).toBe(120_000)
    await waitFor(() => expect(q('[data-project-cost-plus-margins]')!.textContent).toContain('سقف 1,200.00'))
    fireEvent.click(screen.getByTitle('أمر تغيير على العقد'))
    await waitFor(() => expect(screen.getByText('أوامر التغيير السابقة')).toBeTruthy())
    const row = q('[data-change-order-row="ceiling"]')!
    expect(row.textContent).toContain('سقف: من 1,200.00 إلى 2,000.00')
    const rowLine = row.parentElement!
    fireEvent.click(within(rowLine).getByRole('button', { name: 'اعتماد' }))
    await waitFor(() => expect(S().changeOrders[0].status).toBe('approved'))
    expect(S().projects[0].costPlusCeilingMinor).toBe(200_000)
    await waitFor(() => expect(q('[data-project-cost-plus-margins]')!.textContent).toContain('سقف 2,000.00'))
    expect(within(rowLine).queryByRole('button', { name: /تعليم كمُستخلَص/ })).toBeNull()
    expect(screen.getByText(/اعتُمد أمر السقف — طُبِّق السقف الجديد على المشروع/)).toBeTruthy()
  })
  it('مشروع قياسي: لا زر رفع سقف في البطاقة ولا نوع «سقف» في أمر التغيير', async () => {
    S().addProject({ nameAr: 'قياسي', clientName: 'عميل', clientId: S().customers[0].id, contractValueMinor: 100_000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
    render(<MemoryRouter><ProjectsPage /><ToastHost /></MemoryRouter>)
    fireEvent.click(screen.getByTitle('التفاصيل والقيود'))
    await waitFor(() => expect(screen.getByTitle('أمر تغيير على العقد')).toBeTruthy())
    expect(q('[data-project-cost-plus-card]')).toBeNull()
    fireEvent.click(screen.getByTitle('أمر تغيير على العقد'))
    await waitFor(() => expect(screen.getByLabelText('نوع أمر التغيير')).toBeTruthy())
    expect(Array.from((screen.getByLabelText('نوع أمر التغيير') as HTMLSelectElement).options).map((o) => o.value)).toEqual(['amount', 'quantity'])
  })
})
