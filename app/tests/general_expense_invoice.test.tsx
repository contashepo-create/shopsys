import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
vi.mock('../src/data/invoiceCommitLock.ts', () => ({ withInvoiceCommitLock: async (_refresh: unknown, commit: () => unknown) => commit() }))
import { ProjectExpenseWindowView } from '../src/ui/windows/ProjectExpenseWindowView.tsx'
import { ProjectExpensesPage } from '../src/ui/pages/ContractingPages.tsx'
import { useDataStore, useRawDataStore } from '../src/data/repo.ts'
import { vatInputEvidence } from '../src/core/vatDeductionEvidence.ts'
import { useAppStore } from '../src/stores/app.store.ts'
const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
 const setup = { ...app.setup, completed: true, countryCode: 'SA', activityId: 'contracting' as const, modules: ['contracting'] as never[], vatPercent: 15, taxRegistrationStatus: 'registered' as const, allowNegativeTreasury: true }
 useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
 useRawDataStore.setState({ ...original, currentUserId: null, loggedOut: false, appUsers: [], branches: [], activeBranchId: null, projects: [], projectCosts: [], boqItems: [], projectExtracts: [], journal: [], suppliers: [], custodyFiles: [], treasuries: [{ code: '1101', nameAr: 'خزينة', kind: 'cash', isDefault: true }] } as never)
})
afterEach(() => { cleanup(); useRawDataStore.setState(original); useAppStore.setState(app) })
it('يسجل مصروفاً عاماً شامل الضريبة دون مشروع أو أدلة مختلقة مع قيد منفصل عن المشروع', async () => {
 render(<MemoryRouter><ProjectExpenseWindowView /></MemoryRouter>)
 expect((document.querySelector('[data-expense-project-select]') as HTMLSelectElement).value).toBe('')
 fireEvent.change(document.querySelector('[data-expense-line-desc]')!, { target: { value: 'إيجار مكتب' } })
 fireEvent.change(document.querySelector('[data-expense-line-price]')!, { target: { value: '115' } })
 fireEvent.click(screen.getByRole('button', { name: 'الأسعار شاملة الضريبة' }))
 fireEvent.change(document.querySelector('[data-expense-paid-now]')!, { target: { value: '115' } })
 fireEvent.click(document.querySelector('[data-save-project-expense]')!)
 await waitFor(() => expect(S().projectCosts).toHaveLength(1))
 const cost = S().projectCosts[0]
 expect(cost).toMatchObject({ projectId: null, amountMinor: 10000, vatMinor: 1500, grossMinor: 11500 })
 expect(cost.invoiceRef).toBeUndefined(); expect(cost.recoverableVatConfirmed).toBeUndefined()
 const report = vatInputEvidence(S().journal, { from: '2000-01-01', to: '2099-12-31' }, { suppliers: S().suppliers, purchases: [], carPurchaseInvoices: [], projectCosts: S().projectCosts, custodyTxs: [] })
 expect(report.items[0]).toMatchObject({ documentReference: null, status: 'needs_review', reasons: expect.arrayContaining(['document_reference_missing']) })
 expect(S().journal[0].lines.map(line => [line.accountCode, line.debit, line.credit])).toEqual([['5108',10000,0],['2102',1500,0],['1101',0,11500]])
 cleanup(); render(<MemoryRouter><ProjectExpensesPage /></MemoryRouter>)
 expect(screen.getAllByText('مصروف عام للشركة').length).toBeGreaterThan(0)
 fireEvent.click(screen.getByTitle('معاينة تفاصيل البنود والقيد المحاسبي'))
 expect(screen.getByText('الصافي العام (5108)')).toBeTruthy()
})
it.each(['none','exempt'] as const)('يحفظ اختيار %s مستقلاً بلا ضريبة', mode => {
 const cost = S().addProjectCost({ projectId: null, payment: 'cash', lines: [{ description: 'مصاريف', kind: 'other', qty: 1, unitPriceMinor: 10000, taxMode: mode, vatPercent: 15 }] })
 expect(cost.lines?.[0]).toMatchObject({ taxMode: mode, vatPercent: 0, vatMinor: 0, grossMinor: 10000 })
 expect(S().journal[0].lines.map(line => line.accountCode)).toEqual(['5108', '1101'])
})
it('يظهر المتبقي للمورد ويُسدد دون التأثير على مشروع', () => {
 S().addSupplier({ nameAr: 'مورد', phone: '', notes: '', taxNumber: '', commercialReg: '', email: '', address: '', city: '', postalCode: '', buildingNo: '', nationalId: '' })
 const supplierId = S().suppliers[0].id
 const cost = S().addProjectCost({ projectId: null, payment: 'mixed', paidMinor: 3000, supplierId, lines: [{ description: 'إيجار', kind: 'other', qty: 1, unitPriceMinor: 10000, taxMode: 'none' }] })
 expect(cost.dueMinor).toBe(7000)
 expect(S().getOpenSupplierInvoices(supplierId)).toEqual(expect.arrayContaining([expect.objectContaining({docKey: `projcost:${cost.id}`, dueMinor: 7000, docLabel: expect.stringContaining('مصروف عام')})]))
 expect(S().getSupplierBalance(supplierId)).toBe(7000)
 S().postVoucher({ kind: 'payment', treasury: '1101', counterAccountCode: '2101', amountMinor: 7000, description: 'سداد', partyKind: 'supplier', partyId: supplierId })
 expect(S().getSupplierBalance(supplierId)).toBe(0)
 expect(S().getOpenSupplierInvoices(supplierId)).toHaveLength(0)
 expect(S().journal[0].lines[0].accountCode).toBe('5108')
})
it('يرفض ربط مصروف عام ببند مشروع وعدم وجود مورد للآجل دون كتابة', () => {
 const before = S()
 expect(() => S().addProjectCost({ projectId: null, payment: 'credit', amountMinor: 10000 })).toThrow(/المورد/)
 expect(() => S().addProjectCost({ projectId: null, payment: 'cash', lines: [{ description: 'بند', kind: 'other', qty: 1, unitPriceMinor: 100, taxMode: 'none', boqItemId: 42 }] })).toThrow(/جدول الكميات/)
 expect(S()).toBe(before)
})

it('يفصل المصروف العام وقيده بين الفروع ولا يعرضه للفرع الآخر', () => {
 const branches = [
  { id: 1, nameAr: 'رئيسي', isMain: true, warehouseId: 1, treasuryCode: '1101', active: true, customModulesMode: 'all', enabledModules: [] },
  { id: 2, nameAr: 'فرع', isMain: false, warehouseId: 2, treasuryCode: '1102', active: true, customModulesMode: 'all', enabledModules: [] },
 ]
 useRawDataStore.setState({ branches, activeBranchId: 1, treasuries: [{code:'1101',nameAr:'رئيسي',kind:'cash',isDefault:true},{code:'1102',nameAr:'فرع',kind:'cash',isDefault:false}], warehouses: [{id:1,nameAr:'رئيسي',isMain:true},{id:2,nameAr:'فرع',isMain:false}] } as never)
 const cost = S().addProjectCost({ projectId: null, payment: 'cash', amountMinor: 10000, description: 'عام', treasury: '1101' })
 expect(useDataStore.getState().projectCosts.some(row => row.id === cost.id)).toBe(true)
 useRawDataStore.setState({ activeBranchId: 2 })
 expect(useDataStore.getState().projectCosts.some(row => row.id === cost.id)).toBe(false)
 expect(useDataStore.getState().journal.some(row => row.id === cost.journalEntryId)).toBe(false)
})

it('لا يسقط بنداً بدأ إدخاله بقيمة أو كمية غير صالحة بجانب بند صحيح', async () => {
 render(<MemoryRouter><ProjectExpenseWindowView /></MemoryRouter>)
 fireEvent.change(document.querySelector('[data-expense-line-desc]')!, { target: { value: 'إيجار' } })
 fireEvent.change(document.querySelector('[data-expense-line-price]')!, { target: { value: '100' } })
 fireEvent.change(document.querySelector('[data-expense-paid-now]')!, { target: { value: '115' } })
 fireEvent.click(document.querySelector('[data-add-expense-line]')!)
 const quantities = document.querySelectorAll('[data-expense-line-qty]')
 const prices = document.querySelectorAll('[data-expense-line-price]')
 fireEvent.change(quantities[1], { target: { value: '0' } })
 fireEvent.change(prices[1], { target: { value: '25' } })
 fireEvent.click(document.querySelector('[data-save-project-expense]')!)
 await waitFor(() => expect(screen.getByText(/يوجد بند غير مكتمل بلا بيان/)).toBeTruthy())
 expect(S().projectCosts).toHaveLength(0)
 expect(S().journal).toHaveLength(0)
})
