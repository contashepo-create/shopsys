import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { vatReport } from '../src/core/financialReports.ts'

const initial = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 15, 12))
  const setup = { ...app.setup, completed: true, activityId: 'contracting' as const, countryCode: 'SA', taxRegistrationStatus: 'registered' as const, vatPercent: 15, allowNegativeTreasury: true }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({ ...initial, currentUserId: null, activeBranchId: null, branches: [], projects: [], projectCosts: [], journal: [], suppliers: [], treasuries: [{ code: '1101', nameAr: 'خزينة', kind: 'cash', isDefault: true }] } as never)
})
afterEach(() => { useRawDataStore.setState(initial); useAppStore.setState(app); vi.useRealTimers() })
const project = () => S().addProject({ nameAr: 'مشروع', clientName: '', contractValueMinor: 100000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
const args = (projectId: number) => ({ projectId, payment: 'cash' as const, treasury: '1101', description: 'مواد', lines: [{ description: 'مواد', kind: 'materials' as const, qty: 1, unitPriceMinor: 10000, taxMode: 'exclusive' as const, vatPercent: 15 }], invoiceRef: 'INV-42', confirmRecoverableVat: true })

it.each([0, 15])('يقيد مستخلص مشروع بنسبة %s٪ على الإيراد قبل الضريبة وذمة العميل بالإجمالي', rate => {
 S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل', phone: '', notes: '', creditLimitMinor: 0 })
 const customer = S().customers.at(-1)!
 const p = S().addProject({ nameAr: 'مشروع العميل', clientName: customer.nameAr, clientId: customer.id, contractValueMinor: 100000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
 const extract = S().addProjectExtract({ projectId: p.id, grossMinor: 10000, vatPercent: rate, payment: 'credit', description: 'أعمال' })
 expect(extract.totals).toMatchObject({ grossMinor: 10000, vatMinor: rate * 100, dueMinor: 10000 + rate * 100 })
 const lines = S().journal.find(row => row.id === extract.journalEntryId)!.lines
 expect(lines.find(l => l.accountCode === '4107')?.credit).toBe(10000)
 expect(lines.find(l => l.accountCode === '1104')?.debit).toBe(10000 + rate * 100)
 expect(lines.find(l => l.accountCode === '2102')?.credit ?? 0).toBe(rate * 100)
 expect(vatReport(S().journal, { from: '2026-01-01', to: '2026-12-31' }).outputVatMinor).toBe(rate * 100)
})

it('يرفض دفعة مشروع سعودية بلا واقعة ضريبية موثقة ولا يغيّر الحالة (السجلات السابقة لا تُعدَّل)', () => {
 const p = project(), before = S()
 expect(() => S().receiveClientAdvance({ projectId: p.id, amountMinor: 11500, treasury: '1101' })).toThrow(/واقعة ضريبية موثقة/)
 expect(S()).toBe(before)
})

it('يقيد فاتورة مشروع 100 زائد 15 مدخلات مع المرجع والتأكيد، ويطابق التقرير حركة الدفتر', () => {
 const p = project(), cost = S().addProjectCost({ ...args(p.id), confirmRecoverableVat: false })
 expect(cost).toMatchObject({ amountMinor: 10000, vatMinor: 1500, grossMinor: 11500, invoiceRef: 'INV-42' })
 expect(cost.recoverableVatConfirmed).toBeUndefined()
 expect(S().journal.find(row => row.id === cost.journalEntryId)?.lines.map(l => [l.accountCode, l.debit, l.credit])).toEqual([['5110', 10000, 0], ['2102', 1500, 0], ['1101', 0, 11500]])
 expect(vatReport(S().journal, { from: '2026-01-01', to: '2026-12-31' })).toMatchObject({ inputVatMinor: 1500, outputVatMinor: 0, netDueMinor: -1500 })
})
it('لا يختلق مرجعاً مفقوداً ويرفض خصم المدخلات عند منع صفة المنشأة', () => {
 const p = project(), base = args(p.id)
 const cost = S().addProjectCost({ ...base, invoiceRef: ' ' })
 expect(cost.invoiceRef).toBeUndefined()
 expect(cost.recoverableVatConfirmed).toBeUndefined()
 const before = S(), setup = { ...useAppStore.getState().companySetup, taxRegistrationStatus: 'exempt' as const }; useAppStore.setState({ companySetup: setup, setup })
 expect(() => S().addProjectCost(base)).toThrow(/غير مؤهلة/)
 expect(S()).toBe(before)
})
it('يرفض نسبة غير صالحة ولا يخلط الضريبة غير المدخلة بالتكلفة', () => {
 const p = project(), base = args(p.id), before = S()
 for (const rate of [NaN, Infinity, -1, 101]) expect(() => S().addProjectCost({ ...base, lines: [{ ...base.lines[0], vatPercent: rate }] })).toThrow(/نسبة/)
 expect(S()).toBe(before)
 const cost = S().addProjectCost({ projectId: p.id, payment: 'cash', amountMinor: 11500, description: 'تكلفة بلا ضريبة قابلة للخصم' })
 expect(cost.amountMinor).toBe(11500)
 expect(S().journal.find(row => row.id === cost.journalEntryId)?.lines.some(line => line.accountCode === '2102')).toBe(false)
})
it('وجود الرقم الضريبي يتيح خصم مصروف المشروع دون مربع إقرار إضافي', () => {
 const setup = { ...useAppStore.getState().setup, taxRegistrationStatus: 'exempt' as const }
 useAppStore.setState({ setup, companySetup: setup, einvoice: { ...useAppStore.getState().einvoice, taxNumber: '310123456700003' } })
 const p = project(), cost = S().addProjectCost({ ...args(p.id), confirmRecoverableVat: false })
 expect(cost).toMatchObject({ amountMinor: 10000, vatMinor: 1500, invoiceRef: 'INV-42' })
 expect(cost.recoverableVatConfirmed).toBeUndefined()
 expect(S().journal.find(e => e.id === cost.journalEntryId)?.lines).toEqual(expect.arrayContaining([expect.objectContaining({ accountCode: '2102', debit: 1500 })]))
})
