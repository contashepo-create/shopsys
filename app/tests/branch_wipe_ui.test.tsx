/**
 * 1.0.80 — واجهة تصفير بيانات الفرع في إعدادات الفروع: زرّ بجانب اسم الفرع يفتح معاينة
 * «ما يُحذف/ما يبقى/ما يمنع»، والتأكيد يشترط كتابة اسم الفرع وسببًا ورقم المالك؛ الحُرّاس
 * (تحويل بين فروع/سنة مقفلة) تعطّل الزر وتعرض السبب.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { BranchesPage } from '../src/ui/pages/BranchesPage.tsx'
import { BackupPage } from '../src/ui/pages/BackupPage.tsx'
import { clearPreWipeBackupsForTests } from '../src/data/preWipeBackup.ts'
import { ToastHost } from '../src/ui/components/ui.tsx'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { hashPin } from '../src/core/audit.ts'
import type { JournalEntry } from '../src/core/ledger.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const q = (sel: string) => document.querySelector(sel) as HTMLElement | null
const entry = (id: number, branchId: number, extra: Record<string, unknown> = {}): JournalEntry => ({
  id, entryNumber: id, date: '2026-11-10', description: `قيد ${id}`, sourceType: 'manual', sourceId: null, branchId,
  lines: [{ accountCode: '2201', debit: 100, credit: 0 }, { accountCode: '4101', debit: 0, credit: 100 }], ...extra,
}) as JournalEntry
beforeEach(async () => {
  clearPreWipeBackupsForTests()
  useAppStore.setState({ setup: { ...app.setup, modules: [], activityId: 'general', completed: true }, companySetup: undefined, fiscalYears: [] } as never)
  useRawDataStore.setState({
    ...original, currentUserId: null, appUsers: [], loggedOut: false, activeBranchId: null, ownerPinHash: await hashPin('123456'), loginGuard: original.loginGuard,
    branches: [
      { id: 1, nameAr: 'المركز', isMain: true, active: true, warehouseId: 11, treasuryCode: '1101' },
      { id: 2, nameAr: 'فرع جدة', isMain: false, active: true, warehouseId: 22, treasuryCode: '2201', address: 'جدة' },
    ] as never,
    warehouses: [{ id: 11, nameAr: 'مخزن المركز', branchId: 1, isMain: true }, { id: 22, nameAr: 'مخزن جدة', branchId: 2, isMain: false }] as never,
    treasuries: [{ code: '1101', nameAr: 'خزينة المركز', branchId: 1 }, { code: '2201', nameAr: 'خزينة جدة', branchId: 2 }] as never,
    customers: [{ ...EMPTY_EXTENDED, id: 5, nameAr: 'عميل جدة', phone: '', creditLimitMinor: 0, notes: '', branchId: 2 }] as never,
    journal: [entry(1, 1), entry(2, 2)] as never,
    branchWipeRecords: [], idFloors: {}, auditLog: [],
  } as never)
})
afterEach(() => { cleanup(); useRawDataStore.setState(original); useAppStore.setState(app) })

describe('إعدادات الفروع: تصفير بيانات فرع', () => {
  it('الزر يفتح معاينة الأعداد، والتأكيد مشروط باسم الفرع والسبب ورقم المالك، وبعده تُحذف بيانات الفرع ويبقى سجله', async () => {
    render(<MemoryRouter><BranchesPage /><ToastHost /></MemoryRouter>)
    await waitFor(() => expect(q('[data-branch-wipe="2"]')).toBeTruthy())
    expect(q('[data-branch-wipe="1"]')).toBeTruthy()
    fireEvent.click(q('[data-branch-wipe="2"]')!)
    await waitFor(() => expect(q('[data-branch-wipe-dialog]')).toBeTruthy())
    await waitFor(() => expect(q('[data-branch-wipe-row="journal"]')?.textContent).toContain('قيود اليومية'))
    expect(q('[data-branch-wipe-row="customers"]')?.textContent).toContain('عملاء')
    expect(q('[data-branch-wipe-row="journal"]')?.textContent).toContain('1')
    expect(q('[data-branch-wipe-kept]')!.textContent).toContain('يبقى: سجل الفرع')
    expect(q('[data-branch-wipe-blockers]')).toBeNull()
    const confirm = () => q('[data-branch-wipe-confirm-wrap] button') as HTMLButtonElement
    expect(confirm().disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('تأكيد اسم الفرع'), { target: { value: 'فرع جدة' } })
    fireEvent.change(screen.getByLabelText('سبب تصفير الفرع'), { target: { value: 'بيانات تجريبية' } })
    expect(confirm().disabled).toBe(true) // رقم المالك ناقص
    fireEvent.change(screen.getByLabelText('الرقم السري للمالك'), { target: { value: '123456' } })
    await waitFor(() => expect(confirm().disabled).toBe(false))
    expect(confirm().textContent).toContain('تصفير بيانات الفرع (2 سجلًا)')
    fireEvent.click(confirm())
    await waitFor(() => expect(S().branchWipeRecords).toHaveLength(1))
    expect(S().journal.map((row) => row.id)).toEqual([1])
    expect(S().customers).toEqual([])
    expect(S().branches.find((b) => b.id === 2)).toMatchObject({ nameAr: 'فرع جدة', address: 'جدة' })
    expect(screen.getByText(/صُفِّرت بيانات فرع «فرع جدة» — حُذف 2 سجلًا/)).toBeTruthy()
    await waitFor(() => expect(q('[data-branch-wipe-dialog]')).toBeNull())
  })
  it('اسم فرع غير مطابق لا يفعّل الزر، والحارس (تحويل بين فروع) يعرض السبب ويعطّل التأكيد', async () => {
    useRawDataStore.setState({ journal: [entry(1, 1), entry(2, 2, { interBranchTransferId: 9 })] } as never)
    render(<MemoryRouter><BranchesPage /><ToastHost /></MemoryRouter>)
    await waitFor(() => expect(q('[data-branch-wipe="2"]')).toBeTruthy())
    fireEvent.click(q('[data-branch-wipe="2"]')!)
    await waitFor(() => expect(q('[data-branch-wipe-blockers]')).toBeTruthy())
    expect(q('[data-branch-wipe-blockers]')!.textContent).toContain('تحويل بين فروع')
    fireEvent.change(screen.getByLabelText('تأكيد اسم الفرع'), { target: { value: 'فرع مكة' } })
    fireEvent.change(screen.getByLabelText('سبب تصفير الفرع'), { target: { value: 'سبب' } })
    fireEvent.change(screen.getByLabelText('الرقم السري للمالك'), { target: { value: '123456' } })
    const confirm = () => q('[data-branch-wipe-confirm-wrap] button') as HTMLButtonElement
    expect(confirm().disabled).toBe(true)
    expect(S().journal).toHaveLength(2)
  })

  it('صفحة النسخ الاحتياطي تعرض نسخة ما قبل التصفير وتفتحها في مسار الاستعادة المعتمد', async () => {
    const preview = S().previewBranchWipe(2)
    await S().wipeBranchData(2, { reason: 'بيانات تجريبية', ownerPin: '123456', expectedTotalRows: preview.totalRows })
    expect(S().journal.map((row) => row.id)).toEqual([1])
    render(<BackupPage />)
    await waitFor(() => expect(q('[data-pre-wipe-backup]')?.textContent).toContain('فرع جدة'))
    expect(q('[data-pre-wipe-backup]')?.textContent).toContain('2 سجلًا')
    expect(screen.getByText(/اختر ملف نسخة/)).toBeTruthy()
    fireEvent.click(q('[data-pre-wipe-restore]')!)
    await waitFor(() => expect(screen.queryByText(/اختر ملف نسخة/)).toBeNull())
    const summaryLabel = screen.getByText('القيود')
    expect(summaryLabel.nextElementSibling?.textContent).toBe('2') // قيدا فرع جدة قبل الحذف داخل النسخة
  })
})
