/**
 * 1.0.81 — واجهة التسوية الختامية في صفحة المشاريع: زرّ التسوية يفتح النافذة بأرقام الدفتر الحيّة،
 * الموانع تعطّل الاعتماد وتعرض السبب، حفظ المسودة لا يُقفل المشروع، والاعتماد من النافذة
 * يُقفل المشروع ويعرض حالة «معتمدة».
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
vi.mock('../src/data/invoiceCommitLock.ts', () => ({ withInvoiceCommitLock: async (_refresh: unknown, commit: () => unknown) => commit() }))
import { ProjectsPage } from '../src/ui/pages/ContractingPages.tsx'
import { ToastHost } from '../src/ui/components/ui.tsx'
import { renderFinalSettlementHtml } from '../src/ui/print/printFinalSettlement.ts'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const q = (sel: string) => document.querySelector(sel) as HTMLElement | null
beforeEach(() => {
  const setup = { ...app.setup, completed: true, shopName: 'منشأة', countryCode: 'SA', activityId: 'contracting' as const, modules: ['contracting'] as never[], allowNegativeTreasury: true, vatPercent: 15 }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] } as never)
  useRawDataStore.setState({
    ...original, branches: [], activeBranchId: null, currentUserId: null, appUsers: [], customers: [], projects: [], boqItems: [], projectExtracts: [], projectExtractDrafts: [], changeOrders: [], clientAdvances: [], clientAdvanceRefunds: [], retentionReleases: [], projectFinalSettlements: [], journal: [], vouchers: [], clientSettlements: [], sales: [], projectCosts: [], auditLog: [], idFloors: {},
    treasuries: [{ code: '1101', nameAr: 'الخزينة', branchId: null, isMain: true }],
  } as never)
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'جهة حكومية', phone: '', creditLimitMinor: 0, notes: '' })
})
afterEach(() => { cleanup(); useRawDataStore.setState(original); useAppStore.setState(app) })

function addProject(retentionPercent = 0) {
  const p = S().addProject({ nameAr: 'مشروع طريق', clientId: S().customers[0].id, clientName: 'جهة حكومية', contractValueMinor: 50_000, retentionPercent, startDate: '2026-01-01', notes: '' })
  const b = S().addBoqItem({ projectId: p.id, code: '1', descriptionAr: 'رصفة', unit: 'م2', qty: 1000, unitPriceMinor: 50 })
  S().addProjectExtract({ projectId: p.id, description: 'حصر', payment: 'credit', vatPercent: 15, isFinal: true, extractQtyLines: [{ boqItemId: b.id, cumulativeQty: 1000 }] } as never)
  return { p, b }
}
const openModal = async (id: number) => {
  render(<MemoryRouter><ProjectsPage /><ToastHost /></MemoryRouter>)
  await waitFor(() => expect(q(`[data-final-settlement-open="${id}"]`)).toBeTruthy())
  fireEvent.click(q(`[data-final-settlement-open="${id}"]`)!)
  await waitFor(() => expect(q('[data-final-settlement]')).toBeTruthy())
}

describe('التسوية الختامية: الواجهة', () => {
  it('المحتجز القائم يظهر مانعًا ويعطّل الاعتماد؛ حفظ المسودة يبقي المشروع جاريًا', async () => {
    const { p } = addProject(10)
    await openModal(p.id)
    expect(q('[data-final-settlement] [role="alert"]')?.textContent).toMatch(/المحتجز القائم/)
    expect((q('[data-fs-approve]') as HTMLButtonElement).disabled).toBe(true)
    expect(q('[data-fs-number="الرصيد المستحق على العميل"]')?.textContent).toMatch(/57/)
    fireEvent.click(screen.getByRole('button', { name: /حفظ المسودة/ }))
    await waitFor(() => expect(S().projectFinalSettlements.length).toBe(1))
    expect(S().projectFinalSettlements[0]).toMatchObject({ status: 'draft', projectId: p.id })
    expect(S().projects.find((row) => row.id === p.id)?.status).toBe('active')
    await waitFor(() => expect(q('[data-final-settlement] [role="status"]')?.textContent).toContain('مسودة'))
    expect((q('[data-fs-approve]') as HTMLButtonElement).disabled).toBe(true)
  })
  it('بلا موانع: الاعتماد من النافذة يُقفل المشروع ويعرض «معتمدة»، والنموذج المطبوع يذكر الأرقام ولا قيد', async () => {
    const { p } = addProject(0)
    await openModal(p.id)
    expect(q('[data-final-settlement] [role="alert"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /حفظ المسودة/ }))
    await waitFor(() => expect(S().projectFinalSettlements.length).toBe(1))
    await waitFor(() => expect((q('[data-fs-approve]') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(q('[data-fs-approve]')!)
    await waitFor(() => expect(S().projects.find((row) => row.id === p.id)?.status).toBe('completed'))
    await waitFor(() => expect(q('[data-final-settlement] [role="status"]')?.textContent).toContain('معتمدة'))
    expect(S().projectFinalSettlements[0]).toMatchObject({ status: 'approved', projectStatusAtApproval: 'active' })
    const record = S().projectFinalSettlements[0]
    const html = renderFinalSettlementHtml({ shopName: 'منشأة', settings: useAppStore.getState().reportPrint, project: S().projects[0], settlement: record, currency: 'ر.س', fmt: (m) => String(m) })
    expect(html).toContain('التسوية الختامية FST-0001')
    expect(html).toContain('لا قيد جديد')
    expect(html).toContain('الرصيد المستحق على العميل')
    expect(html).toContain('أُقفل المشروع بهذه التسوية')
    expect(html).not.toContain('undefined')
  })
})
