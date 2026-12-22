/**
 * 1.0.85 — واجهة إعادة فتح الختامي في صفحة المشاريع: الزر لا يظهر إلا والعلم مفعّل،
 * النافذة تعرض الختامي المقفل وتطلب السبب والمرجع والإقرار، والإصدار يُنشئ RFX-0001
 * ولا يغيّر الختامي أو قيده، ثم تعرض حالة «مُعاد فتحه» دون نموذج جديد.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
vi.mock('../src/data/invoiceCommitLock.ts', () => ({ withInvoiceCommitLock: async (_refresh: unknown, commit: () => unknown) => commit() }))
import { ProjectsPage } from '../src/ui/pages/ContractingPages.tsx'
import { ToastHost } from '../src/ui/components/ui.tsx'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const q = (sel: string) => document.querySelector(sel) as HTMLElement | null
beforeEach(() => {
  const setup = { ...app.setup, completed: true, shopName: 'منشأة', countryCode: 'SA', activityId: 'contracting' as const, modules: ['contracting'] as never[], allowNegativeTreasury: true, vatPercent: 15 }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] } as never)
  useRawDataStore.setState({
    ...original, branches: [], activeBranchId: null, currentUserId: null, appUsers: [], customers: [], projects: [], boqItems: [], projectExtracts: [], projectExtractDrafts: [], changeOrders: [], clientAdvances: [], clientAdvanceRefunds: [], retentionReleases: [], projectFinalSettlements: [], finalExtractReopens: [], finalExtractReopenEnabled: false,
    journal: [], vouchers: [], clientSettlements: [], auditLog: [],
    treasuries: [{ code: '1101', nameAr: 'الخزينة', branchId: null, isMain: true }],
  } as never)
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'جهة حكومية', phone: '', creditLimitMinor: 0, notes: '' })
})
afterEach(() => { cleanup(); useRawDataStore.setState(original); useAppStore.setState(app) })

function addFinalProject() {
  const p = S().addProject({ nameAr: 'مشروع طريق', clientId: S().customers[0].id, clientName: 'جهة حكومية', contractValueMinor: 50_000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
  const b = S().addBoqItem({ projectId: p.id, code: '1', descriptionAr: 'رصفة', unit: 'م2', qty: 1000, unitPriceMinor: 50 })
  const final = S().addProjectExtract({ projectId: p.id, description: 'ختامي', payment: 'credit', vatPercent: 15, isFinal: true, extractQtyLines: [{ boqItemId: b.id, cumulativeQty: 1000 }] } as never)
  return { p, b, final }
}
const renderPage = () => render(<MemoryRouter><ProjectsPage /><ToastHost /></MemoryRouter>)

describe('إعادة فتح الختامي: الواجهة', () => {
  it('العلم معطّل: لا زر لإعادة الفتح على مشروع له ختامي', async () => {
    const { p } = addFinalProject()
    renderPage()
    await waitFor(() => expect(q(`[data-final-settlement-open="${p.id}"]`)).toBeTruthy())
    expect(q(`[data-final-reopen-open="${p.id}"]`)).toBeNull()
  })
  it('العلم مفعّل: الإقرار إلزامي، والإصدار يُنشئ RFX-0001 بتاريخ اليوم ولا يمسّ الختامي', async () => {
    const { p, final } = addFinalProject()
    S().setFinalExtractReopenEnabled(true)
    const finalBefore = JSON.stringify(S().projectExtracts.find((row) => row.id === final.id)), journalBefore = JSON.stringify(S().journal)
    renderPage()
    await waitFor(() => expect(q(`[data-final-reopen-open="${p.id}"]`)).toBeTruthy())
    fireEvent.click(q(`[data-final-reopen-open="${p.id}"]`)!)
    await waitFor(() => expect(q('[data-final-reopen]')).toBeTruthy())
    expect(q('[data-final-reopen] [role="status"]')?.textContent).toMatch(/الختامي PRX-\d+ بتاريخ/)
    expect(q('[data-final-reopen] [role="alert"]')).toBeNull()
    const submit = q('[data-final-reopen-submit]') as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('سبب إعادة الفتح'), { target: { value: 'أمر تغيير إضافي من الجهة' } })
    fireEvent.change(screen.getByLabelText('مرجع المستند المبرر'), { target: { value: 'CO-0003' } })
    expect(submit.disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('إقرار أثر إعادة الفتح'))
    expect(submit.disabled).toBe(false)
    fireEvent.click(submit)
    await waitFor(() => expect(S().finalExtractReopens.length).toBe(1))
    expect(S().finalExtractReopens[0]).toMatchObject({ number: 'RFX-0001', projectId: p.id, finalExtractId: final.id, reason: 'أمر تغيير إضافي من الجهة', evidenceReference: 'CO-0003' })
    expect(JSON.stringify(S().projectExtracts.find((row) => row.id === final.id))).toBe(finalBefore)
    expect(JSON.stringify(S().journal)).toBe(journalBefore)
    await waitFor(() => expect(q('[data-final-reopen]')).toBeNull())
    fireEvent.click(q(`[data-final-reopen-open="${p.id}"]`)!)
    await waitFor(() => expect(q('[data-final-reopen]')?.textContent).toContain('الختامي مُعاد فتحه'))
    expect(q('[data-final-reopen-submit]')).toBeNull()
    expect(q('[data-final-reopen]')?.textContent).toContain('CO-0003')
  })
})
