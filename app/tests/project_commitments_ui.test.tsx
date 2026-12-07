/**
 * واجهة التزامات المتعهدَين — 2026-12-07 (قرار المالك: الالتزام من الاعتماد).
 * ① أمر الشراء: حقل «مشروع المقاولات» في المحرر، شريحة المشروع في القائمة،
 *    وزر الإرسال للمورد يفتح تأكيدًا صريحًا حين يرفع الالتزام المواد فوق موازنتها.
 * ② موازنة المشروع: عمودا «ملتزم» و«المتاح» وتفصيل الالتزامات أسفل الجدول.
 * ③ بطاقة EVM: «ملتزم» و«الفعلي + الملتزم».
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))

const { useRawDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { PurchaseOrdersPage } = await import('../src/ui/pages/PurchaseOrdersPage.tsx')
const { ProjectBudgetPage } = await import('../src/ui/pages/ContractingPlanPages.tsx')
const { EvmDashboardPage } = await import('../src/ui/pages/ProjectOpsPages.tsx')
const { ToastHost } = await import('../src/ui/components/ui.tsx')
const { ConfirmHost } = await import('../src/ui/components/ConfirmDialog.tsx')

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
  localStorage.clear()
  const setup = { ...app.setup, completed: true, countryCode: 'EG', activityId: 'contracting' as const, modules: ['contracting', 'inventory', 'purchases'] as never[], shopName: 'منشأة', vatPercent: 0 }
  useAppStore.setState({ ...app, setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({ ...original, branches: [], activeBranchId: null, currentUserId: null, customers: [], suppliers: [], items: [], projects: [], projectBudgets: [], projectCosts: [], purchaseOrders: [], boqItems: [], journal: [] })
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل', phone: '', creditLimitMinor: 0, notes: '' })
  const p = S().addProject({ nameAr: 'برج الاختبار', clientName: 'عميل', clientId: S().customers[0].id, contractValueMinor: 1_000_000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
  S().setProjectBudget(p.id, [{ kind: 'materials', amountMinor: 800 }])
  S().addPurchaseOrder({ supplierId: null, supplierName: 'مورد الأسمنت', date: '2026-02-01', expectedDate: '2026-02-10', warehouseId: null, notes: '', projectId: p.id, lines: [{ itemId: 0, nameAr: 'أسمنت', qty: 10, receivedQty: 0, unitAr: 'كيس', unitPriceMinor: 100, vatPercent: 0, notes: '' }] })
})
afterEach(() => { cleanup(); useRawDataStore.setState(original); useAppStore.setState(app) })

describe('أمر الشراء: مشروع مرتبط + حارس الالتزام عند الإرسال', () => {
  it('المحرر يعرض حقل «مشروع المقاولات» بالخيار الافتراضي «لا مشروع» — الربط نفسه يُختبر على المستودع', () => {
    render(<MemoryRouter><PurchaseOrdersPage /><ToastHost /><ConfirmHost /></MemoryRouter>)
    fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent?.includes('أمر شراء'))!)
    expect(document.querySelector('[data-po-project-select]')!.textContent).toContain('لا مشروع')
  })

  it('القائمة تعرض شريحة المشروع، والإرسال فوق الموازنة يطلب تأكيدًا صريحًا ثم يعتمد', async () => {
    render(<MemoryRouter><PurchaseOrdersPage /><ToastHost /><ConfirmHost /></MemoryRouter>)
    expect(document.querySelector('[data-po-project]')!.textContent).toContain('برج الاختبار')
    const send = document.querySelector('button[title="إرسال للمورد"]') as HTMLButtonElement
    expect(send).toBeTruthy()
    fireEvent.click(send)
    await waitFor(() => expect(document.querySelector('[data-confirm-dialog="commitment-over-budget"]')).toBeTruthy(), { timeout: 8000 })
    expect(document.querySelector('[data-confirm-dialog="commitment-over-budget"]')!.textContent).toContain('فوق موازنتها')
    expect(S().purchaseOrders[0].status).toBe('draft')
    fireEvent.click(document.querySelector('[data-confirm-accept]')!)
    await waitFor(() => expect(S().purchaseOrders[0].status).toBe('sent'), { timeout: 8000 })
  })

  it('الإرسال ضمن الموازنة يمرّ بلا نافذة تأكيد', () => {
    S().setProjectBudget(S().projects[0].id, [{ kind: 'materials', amountMinor: 5000 }])
    render(<MemoryRouter><PurchaseOrdersPage /><ToastHost /><ConfirmHost /></MemoryRouter>)
    fireEvent.click(document.querySelector('button[title="إرسال للمورد"]')!)
    expect(S().purchaseOrders[0].status).toBe('sent')
    expect(document.querySelector('[data-confirm-dialog]')).toBeNull()
  })
})

describe('موازنة المشروع: أعمدة الملتزم والمتاح وتفصيل الالتزامات', () => {
  it('يعرض الملتزم والمتاح للفئة وللإجمالي، ويسرد أمر الشراء المفتوح', () => {
    const p = S().projects[0]
    S().setProjectBudget(p.id, [{ kind: 'materials', amountMinor: 5000 }])
    S().setPurchaseOrderStatus(S().purchaseOrders[0].id, 'sent')
    render(<MemoryRouter><ProjectBudgetPage /></MemoryRouter>)
    expect(document.querySelector('[data-budget-committed="materials"]')!.textContent).toBe('10.00')
    expect(document.querySelector('[data-budget-available="materials"]')!.textContent).toBe('40.00')
    expect(document.querySelector('[data-budget-committed="total"]')!.textContent).toBe('10.00')
    expect(document.querySelector('[data-budget-available="total"]')!.textContent).toBe('40.00')
    const card = document.querySelector(`[data-project-commitments="${p.id}"]`)!
    expect(card.textContent).toContain('PO-0001')
    expect(card.textContent).toContain('مورد الأسمنت')
    expect(document.querySelector('[data-project-commitments-total]')!.textContent).toContain('10.00')
    expect(document.body.textContent).toContain('ضمن الموازنة')
  })

  it('بلا التزامات: الأعمدة «—» وبطاقة تفصيل بلا مصادر', () => {
    render(<MemoryRouter><ProjectBudgetPage /></MemoryRouter>)
    expect(document.querySelector('[data-budget-committed="materials"]')!.textContent).toBe('—')
    expect(document.querySelector('[data-budget-available="materials"]')!.textContent).toBe('8.00')
    expect(document.querySelector('[data-project-commitment]')).toBeNull()
  })
})

describe('بطاقة EVM: الملتزم بجانب الفعلي', () => {
  it('تعرض «ملتزم» و«الفعلي + الملتزم» بقيم الالتزام المفتوح', () => {
    S().setProjectBudget(S().projects[0].id, [{ kind: 'materials', amountMinor: 5000 }])
    S().setPurchaseOrderStatus(S().purchaseOrders[0].id, 'sent')
    S().addBoqItem({ projectId: S().projects[0].id, code: '1', descriptionAr: 'دهانات', unit: 'م2', qty: 10, unitPriceMinor: 1000 })
    render(<MemoryRouter><EvmDashboardPage /></MemoryRouter>)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: String(S().projects[0].id) } })
    const kpis = document.querySelector('[data-evm-kpis]')!
    expect(kpis.textContent).toContain('ملتزم — أوامر شراء/عقود باطن مفتوحة')
    expect(kpis.textContent).toContain('10.00')
    expect(kpis.textContent).toContain('الفعلي + الملتزم')
  })
})
