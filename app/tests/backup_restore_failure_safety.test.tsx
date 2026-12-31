import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BackupPage } from '../src/ui/pages/BackupPage.tsx'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import * as persistence from '../src/data/persistentStorage.ts'
import * as secure from '../src/data/secureStorage.ts'
import * as desktop from '../src/data/desktopBridge.ts'
import { buildBackup } from '../src/core/backup.ts'
import { useToast } from '../src/ui/components/ui.tsx'
import * as restoreBarrier from '../src/data/restoreWriterBarrier.ts'

const data = useRawDataStore.getState(), app = useAppStore.getState()
const years = [{ id: 4, branchId: 2, status: 'closed' as const, startDate: '2025-01-01', endDate: '2025-12-31', nameAr: '2025' }]
const closing = { id: 1, entryNumber: 1, date: '2025-12-31', description: 'إقفال', sourceType: 'year_closing', sourceId: 99, sourceCollection: 'fiscalYears', branchId: 2, lines: [{ accountCode: '1101', debit: 100, credit: 0 }, { accountCode: '4101', debit: 0, credit: 100 }], createdBy: 'test', createdAt: '2025-12-31', reversedByEntryId: null, reversesEntryId: null }
const backup = (store: object, appState: unknown = null) => buildBackup({ appState, storeState: { state: store }, appDataVersion: 1, shopName: 'اختبار' })
async function selectBackup(value: ReturnType<typeof backup>) {
  const view = render(<BackupPage />)
  fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [new File([JSON.stringify(value)], 'backup.json', { type: 'application/json' })] } })
  await screen.findByText('نسخة سليمة — البصمة مطابقة')
  fireEvent.change(screen.getByPlaceholderText('اكتب هنا…'), { target: { value: 'استبدال' } })
  const pin = view.container.querySelector('input[type="password"]')
  if (pin) fireEvent.change(pin, { target: { value: '123456' } })
  return screen.getByText('استعادة الآن')
}
const acquiredBarriers: Array<() => void> = []
const acquireBarrier = restoreBarrier.acquireRestoreWriterBarrier
beforeEach(() => {
  vi.spyOn(restoreBarrier, 'acquireRestoreWriterBarrier').mockImplementation(async (...args) => {
    const release = await acquireBarrier(...args)
    acquiredBarriers.push(release)
    return release
  })
  useRawDataStore.setState({ ...data, projectDeletionRecords: [], projects: [] })
  useAppStore.setState({ fiscalYears: years })
})
afterEach(() => { cleanup(); for (const release of acquiredBarriers.splice(0)) release(); vi.restoreAllMocks(); useRawDataStore.setState(data); useAppStore.setState(app); useToast.getState().clear() })

it('عند غياب إعدادات النسخة يفحص مرجع الإقفال مقابل السنوات التي ستبقى فعلاً وليس حقلاً قديماً داخل البيانات', async () => {
  const write = vi.fn()
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [closing], treasuries: [], fiscalYears: [{ ...years[0], id: 99 }] }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().kind).toBe('error'))
  expect(useToast.getState().msg).toContain('غير موجود')
  expect(write).not.toHaveBeenCalled()
})
it('يرفض سنوات مالية تالفة قبل كتابة أي مخزن', async () => {
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: 'bad' } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('السنوات المالية'))
  expect(write).not.toHaveBeenCalled()
})
it('الختم بعد تغيير السر يوقف الاستعادة قبل كتابة الإعدادات', async () => {
  vi.spyOn(secure, 'isStorageSealed').mockReturnValue(true)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('مختوم'))
  expect(write).not.toHaveBeenCalled()
})
it('فشل كتابة البيانات بعد الإعدادات يظهر تحذيراً ثابتاً ويعطّل تكرار الاستعادة في الصفحة', async () => {
  const setting = vi.fn(async () => undefined), store = vi.fn(async () => { throw new Error('disk failed') })
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: setting, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: store, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('قد تكون الإعدادات أو البيانات قد تغيرت جزئياً'))
  expect(setting).toHaveBeenCalledTimes(1); expect(store).toHaveBeenCalledTimes(1)
  expect((screen.getByText('استعادة الآن').closest('button') as HTMLButtonElement).disabled).toBe(true)
})

it('يرفض نسخة قديمة تحذف قيداً محلياً قبل كتابة أي مخزن', async () => {
  const local = { id: 1, entryNumber: 1, date: '2025-01-01', description: 'إيراد', sourceType: 'manual', sourceId: null, lines: [{ accountCode: '1101', debit: 100, credit: 0 }, { accountCode: '4101', debit: 0, credit: 100 }], createdAt: '2025-01-01', createdBy: 'م', reversedByEntryId: null, reversesEntryId: null }
  useRawDataStore.setState({ journal: [local] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('تسقط قيوداً محلية'))
  expect(write).not.toHaveBeenCalled(); expect(useRawDataStore.getState().journal).toEqual([local])
})

it('يرفض استعادة إعدادات تفتح فترة مقفلة محلياً قبل أي كتابة', async () => {
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: [{ ...years[0], status: 'open' }] } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('تغيّر السنة المالية المحلية'))
  expect(write).not.toHaveBeenCalled()
})

it('يرفض قيداً إضافياً في فترة محلية مقفلة حتى لو حفظت النسخة القيود السابقة', async () => {
  const local = { id: 1, entryNumber: 1, branchId: 2, date: '2025-01-01', description: 'إيراد', sourceType: 'manual', sourceId: null, lines: [{ accountCode: '1101', debit: 100, credit: 0 }, { accountCode: '4101', debit: 0, credit: 100 }], createdAt: '2025-01-01', createdBy: 'م', reversedByEntryId: null, reversesEntryId: null }
  useRawDataStore.setState({ journal: [local] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [local, { ...local, id: 2, entryNumber: 2 }], treasuries: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('السنة المالية المقفلة'))
  expect(write).not.toHaveBeenCalled()
})

it('يرفض إسقاط سجل التواصل من مستند باقٍ قبل كتابة النسخة', async () => {
  const event = { customerId: 9, capturedAt: '2025-01-01T10:00:00', capturedBy: 'م', customerName: 'جهة', profile: { contactPerson: 'سارة' } }
  const project = { id: 11, customerContactHistory: [event] }
  useRawDataStore.setState({ projects: [project] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [], projects: [{ id: 11 }] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('سجل التواصل التاريخي'))
  expect(write).not.toHaveBeenCalled()
})
it('يرفض نسخة تُسقط إذن صرف المواد المحلي قبل كتابة أي مخزن', async () => {
  useRawDataStore.setState({ materialRequisitions: [{ id: 1, journalEntryId: 4, projectId: 1, status: 'issued' }], stockMoves: [], projectCosts: [], journal: [] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [], materialRequisitions: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('صرف المواد'))
  expect(write).not.toHaveBeenCalled(); expect(useRawDataStore.getState().materialRequisitions).toHaveLength(1)
})

it('يرفض استعادة نسخة تحذف محضر كميات محلياً قبل كتابة الإعدادات والبيانات', async () => {
  const closeout = { id: 4, projectId: 1, basis: 'محضر' }
  useRawDataStore.setState({ projectCloseouts: [closeout], quotationDeletionRecords: [], surveyDeletionRecords: [], journal: [] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [], projectCloseouts: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('سجل محاضر الكميات'))
  expect(write).not.toHaveBeenCalled(); expect(useRawDataStore.getState().projectCloseouts).toEqual([closeout])
})
it('يرفض نسخة تعيد عرضاً محذوفاً مع سجله حتى إن لم يكن هناك سجل محلي', async () => {
  useRawDataStore.setState({ projectCloseouts: [], quotationDeletionRecords: [], surveyDeletionRecords: [], journal: [], quotations: [] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [], quotationDeletionRecords: [{ id: 5 }], quotations: [{ id: 5 }] }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('عرض سعر محذوف'))
  expect(write).not.toHaveBeenCalled()
})

it.each(['data', 'settings'] as const)('يرفض نسخة تحاول استبدال إجراء %s قبل كتابة أي مخزن', async which => {
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const store = which === 'data' ? { journal: [], treasuries: [], postSale: null } : { journal: [], treasuries: [] }
  const settings = which === 'settings' ? { state: { fiscalYears: years, setBackupIntervalMinutes: null } } : { state: { fiscalYears: years } }
  const button = await selectBackup(backup(store, settings))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('حقلاً محظوراً'))
  expect(write).not.toHaveBeenCalled(); expect(typeof useRawDataStore.getState().postSale).toBe('function'); expect(typeof useAppStore.getState().setBackupIntervalMinutes).toBe('function')
})
it('يرفض غلاف إعدادات بحالة فارغة غير صالحة بدلاً من اعتباره إعدادات قديمة', async () => {
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [] }, { state: null }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('حالة المتجر أو الإعدادات'))
  expect(write).not.toHaveBeenCalled()
})
it('عند تغير البيانات أثناء انتظار حفظ الإعدادات يحذر ولا يكتب البيانات المستعادة حتى لو أُعيدت الحالة', async () => {
  let release!: () => void
  const setting = vi.fn(() => new Promise<void>(resolve => { release = resolve })), store = vi.fn(async () => undefined)
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: setting, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: store, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button); await waitFor(() => expect(setting).toHaveBeenCalledTimes(1))
  // محاكاة مسار غير مشمول بالحارس المحلي لاختبار المراقب الاحتياطي أيضاً.
  vi.spyOn(restoreBarrier, 'assertRestoreLocalWritesAllowed').mockImplementation(() => {})
  const old = useRawDataStore.getState().customers
  useRawDataStore.setState({ customers: [{ id: 99, nameAr: 'تغيير متزامن' }] } as never)
  useRawDataStore.setState({ customers: old })
  release()
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('تغيرت البيانات أو الإعدادات أثناء الاستعادة'))
  expect(store).not.toHaveBeenCalled(); expect((screen.getByText('استعادة الآن').closest('button') as HTMLButtonElement).disabled).toBe(true)
})
it('بعد بدء كتابة البيانات لا يدعي نجاح الاستعادة إذا تغيرت الإعدادات في انتظار التأكيد', async () => {
  let release!: () => void
  const store = vi.fn(() => new Promise<void>(resolve => { release = resolve }))
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: store, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [] }))
  fireEvent.click(button); await waitFor(() => expect(store).toHaveBeenCalledTimes(1))
  // مسار متجاوز للحارس لإبقاء اختبار الكشف بعد بدء الكتابة.
  vi.spyOn(restoreBarrier, 'assertRestoreLocalWritesAllowed').mockImplementation(() => {})
  useAppStore.setState({ backupIntervalMinutes: 25 }); release()
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('تغيرت البيانات أو الإعدادات أثناء الاستعادة'))
  expect(useToast.getState().kind).toBe('error'); expect((screen.getByText('استعادة الآن').closest('button') as HTMLButtonElement).disabled).toBe(true)
})
it('يوقف إجراءات المخزنين والكتابة المباشرة وإعادة الترطيب أثناء استعادة لم يُؤكّد حفظها', async () => {
  let fail!: (error: Error) => void
  const setting = vi.fn(() => new Promise<void>((_resolve, reject) => { fail = reject }))
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: setting, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button); await waitFor(() => expect(setting).toHaveBeenCalledTimes(1))
  const before = useAppStore.getState().backupIntervalMinutes
  expect(() => useAppStore.getState().setBackupIntervalMinutes(31)).toThrow(/العمل متوقف/)
  expect(() => useAppStore.setState({ backupIntervalMinutes: 31 })).toThrow(/العمل متوقف/)
  expect(useAppStore.getState().backupIntervalMinutes).toBe(before)
  expect(() => useRawDataStore.setState({ customers: [] })).toThrow(/العمل متوقف/)
  expect(() => useRawDataStore.getState().markAllNotificationsRead(['restore-test'])).toThrow(/العمل متوقف/)
  expect(() => useRawDataStore.persist.rehydrate()).toThrow(/العمل متوقف/)
  expect(() => useAppStore.persist.rehydrate()).toThrow(/العمل متوقف/)
  fail(new Error('تعذر الحفظ'))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('تعذر تأكيد الاستعادة'))
  expect(() => useAppStore.getState().toggleTheme()).toThrow(/العمل متوقف/)
  expect(write).not.toHaveBeenCalled()
})

it('يرفض تأكيد الاستعادة إن تغير جيل السر أثناء كتابة الإعدادات', async () => {
  let release!: () => void, generation = 1
  vi.spyOn(secure, 'storageWriteGeneration').mockImplementation(() => generation)
  const setting = vi.fn(() => new Promise<void>(resolve => { release = resolve })), store = vi.fn(async () => undefined)
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: setting, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: store, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button); await waitFor(() => expect(setting).toHaveBeenCalledTimes(1))
  generation = 2; release()
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('تغير مفتاح التخزين'))
  expect(store).not.toHaveBeenCalled()
})
it('يرفض نسخة تسقط تحصيل محتجز محلي قبل كتابة الإعدادات أو البيانات', async () => {
  const release = { id: 3, projectId: 9, amountMinor: 100, journalEntryId: 4 }
  useRawDataStore.setState({ retentionReleases: [release], projectExtracts: [] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [], retentionReleases: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('تحصيل المحتجز'))
  expect(write).not.toHaveBeenCalled(); expect(useRawDataStore.getState().retentionReleases).toEqual([release])
})
it('يرفض استعادة نسخة تُسقط أصل دفعة مقدمة قبل كتابة أي مخزن', async () => {
  const advance = { id: 4, projectId: 1, date: '2026-01-01', amountMinor: 500, recoveredMinor: 0, journalEntryId: 7 }
  useRawDataStore.setState({ clientAdvances: [advance], journal: [] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [], clientAdvances: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('أصل دفعة المقدمة'))
  expect(write).not.toHaveBeenCalled(); expect(useRawDataStore.getState().clientAdvances).toEqual([advance])
})
it('يرفض استعادة تغير رصيد مقدمة دون مستخلص موافق قبل كتابة المخزنين', async () => {
  const advance = { id: 4, projectId: 1, date: '2026-01-01', amountMinor: 500, recoveredMinor: 0, journalEntryId: 7 }
  useRawDataStore.setState({ clientAdvances: [advance], projectExtracts: [], journal: [] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [], clientAdvances: [{ ...advance, recoveredMinor: 100 }], projectExtracts: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('لا يطابق تغيّر مستخلصات'))
  expect(write).not.toHaveBeenCalled(); expect(useRawDataStore.getState().clientAdvances).toEqual([advance])
})
it('يرفض استعادة تغيّر استرداد مستخلص وحده قبل كتابة أي مخزن', async () => {
  const advance = { id: 4, projectId: 1, date: '2026-01-01', amountMinor: 500, recoveredMinor: 100, journalEntryId: 7 }
  const extract = { id: 3, projectId: 1, advanceRecoveryMinor: 100 }
  useRawDataStore.setState({ clientAdvances: [advance], projectExtracts: [extract], journal: [] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [], clientAdvances: [advance], projectExtracts: [{ ...extract, advanceRecoveryMinor: 50 }] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('لا يطابق تغيّر مستخلصات'))
  expect(write).not.toHaveBeenCalled(); expect(useRawDataStore.getState().projectExtracts).toEqual([extract])
})
it('يرفض استعادة تحذف تخصيص مقدمة موثق دون كتابة مخزني JSON', async () => {
  const advance = { id: 4, projectId: 1, date: '2026-01-01', amountMinor: 500, recoveredMinor: 100, journalEntryId: 7 }
  const extract = { id: 3, projectId: 1, journalEntryId: 9, advanceRecoveryMinor: 100, advanceAllocations: [{ advanceId: 4, journalEntryId: 7, amountMinor: 100 }] }
  useRawDataStore.setState({ clientAdvances: [advance], projectExtracts: [extract], journal: [] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [], clientAdvances: [advance], projectExtracts: [{ ...extract, advanceAllocations: undefined }] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('تسقط توزيع'))
  expect(write).not.toHaveBeenCalled(); expect(useRawDataStore.getState().projectExtracts).toEqual([extract])
})
it('يرفض استعادة JSON تسقط لقطة توزيع راتب قسيمة قبل كتابة المخزنين', async () => {
  const slip = { id: 1, employeeId: 1, projectAllocation: { version: 1, projects: [{ projectId: 1, basisPoints: 10000 }] } }
  useRawDataStore.setState({ payrollSlips: [slip], journal: [] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [], payrollSlips: [{ ...slip, projectAllocation: undefined }] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('توزيع الرواتب'))
  expect(write).not.toHaveBeenCalled(); expect(useRawDataStore.getState().payrollSlips).toEqual([slip])
})
it('يرفض JSON يسقط المستخلص المخصص رغم حفظ التحصيل قبل بدء أي كتابة', async () => {
  const extract = { id: 5, projectId: 9, journalEntryId: 2, totals: { retentionMinor: 100 } }
  const release = { id: 3, projectId: 9, amountMinor: 100, journalEntryId: 4, allocationEvidence: { version: 1, allocations: [{ extractId: 5, journalEntryId: 2, amountMinor: 100 }] } }
  useRawDataStore.setState({ projectExtracts: [extract], retentionReleases: [release], clientAdvances: [], journal: [], projects: [], payrollSlips: [] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [], projectExtracts: [], retentionReleases: [release], clientAdvances: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('أساس توزيع تحصيل المحتجز'))
  expect(write).not.toHaveBeenCalled(); expect(useRawDataStore.getState().projectExtracts).toEqual([extract])
})
it('يرفض نسخة JSON تضيف قيداً بمعرف محلي مكرر قبل كتابة أي مخزن', async () => {
  const entry = { id: 1, entryNumber: 1, date: '2026-01-01', description: 'قيد', sourceType: 'manual', sourceId: null, lines: [{ accountCode: '1101', debit: 100, credit: 0 }, { accountCode: '4101', debit: 0, credit: 100 }], createdAt: '2026-01-01', createdBy: 'م', reversedByEntryId: null, reversesEntryId: null }
  useRawDataStore.setState({ journal: [entry] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [entry, { ...entry, description: 'مكرر' }], treasuries: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('معرف قيد غير صالح أو مكرراً'))
  expect(write).not.toHaveBeenCalled(); expect(useRawDataStore.getState().journal).toEqual([entry])
})

it('يرفض نسخة قديمة تخفض عداد الخطابات حتى بعد حذف الخطاب، قبل كتابة أي مخزن', async () => {
  useRawDataStore.setState({ letterNumberCounters: { 'branch-2:2026': 7 } })
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [], letterNumberCounters: { 'branch-2:2026': 3 } }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('عداد الخطابات'))
  expect(write).not.toHaveBeenCalled(); expect(useRawDataStore.getState().letterNumberCounters['branch-2:2026']).toBe(7)
})

it('يرفض JSON يُسقط عميلاً محلياً قبل كتابة الإعدادات أو البيانات', async () => {
  const customer = { id: 91, nameAr: 'عميل محلي' }
  useRawDataStore.setState({ customers: [customer], journal: [] } as never)
  const write = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: write, removeItem: vi.fn() })
  const button = await selectBackup(backup({ journal: [], treasuries: [], customers: [] }, { state: { fiscalYears: years } }))
  fireEvent.click(button)
  await waitFor(() => expect(useToast.getState().msg).toContain('تسقط سجلاً محلياً من customers'))
  expect(write).not.toHaveBeenCalled()
  expect(useRawDataStore.getState().customers).toEqual([customer])
})

it('يرفض JSON يسقط مرفق فاتورة محلي قبل كتابة البيانات أو الإعدادات', async () => {
  const file = { id:1, documentKind:'sale', documentId:7, name:'ملف', mime:'application/pdf', dataUrl:'data:application/pdf;base64,YWJj', addedBy:'م', addedAt:'2026-01-01' }
  useRawDataStore.setState({ documentFiles:[file] } as never)
  const write=vi.fn()
  vi.spyOn(persistence,'settingsAppStorage').mockReturnValue({getItem:vi.fn(),setItem:write,removeItem:vi.fn()})
  vi.spyOn(persistence,'appStorage').mockReturnValue({getItem:vi.fn(),setItem:write,removeItem:vi.fn()})
  const button=await selectBackup(backup({journal:[],treasuries:[],documentFiles:[]},{state:{fiscalYears:years}}))
  fireEvent.click(button);await waitFor(()=>expect(useToast.getState().msg).toContain('تسقط مرفقاً'))
  expect(write).not.toHaveBeenCalled();expect(useRawDataStore.getState().documentFiles).toEqual([file])
})
it('يرفض JSON يبدل محتوى مرفق مريض قبل أي كتابة', async () => {
  const attachment={id:1,patientId:7,kind:'xray',name:'أشعة',mime:'image/png',dataUrl:'data:image/png;base64,YWJj',addedAt:'2026',notes:''}
  useRawDataStore.setState({patientAttachments:[attachment]} as never)
  const write=vi.fn()
  vi.spyOn(persistence,'settingsAppStorage').mockReturnValue({getItem:vi.fn(),setItem:write,removeItem:vi.fn()})
  vi.spyOn(persistence,'appStorage').mockReturnValue({getItem:vi.fn(),setItem:write,removeItem:vi.fn()})
  const button=await selectBackup(backup({journal:[],treasuries:[],patientAttachments:[{...attachment,dataUrl:'data:image/png;base64,ZGVm'}]},{state:{fiscalYears:years}}))
  fireEvent.click(button);await waitFor(()=>expect(useToast.getState().msg).toContain('تغيّر محتوى مرفق'))
  expect(write).not.toHaveBeenCalled();expect(useRawDataStore.getState().patientAttachments).toEqual([attachment])
})


function desktopRestoreStorage(write: (...args: never[]) => unknown): persistence.DesktopStateStorage {
  const store = Object.create(persistence.DesktopStateStorage.prototype) as persistence.DesktopStateStorage
  store.prepareRestoreRevision = vi.fn().mockResolvedValue(0)
  store.setRestoreItem = write as persistence.DesktopStateStorage['setRestoreItem']
  store.prepareRestorePairItem = vi.fn(async (storeName, payloadJson, expectedRevision) => ({ storeName, payloadJson, expectedRevision }))
  return store
}

it('تغيّر الحالة أثناء تحضير مراجعة المخزن يمنع النسخ والكتابة حتى إن أُعيدت الحالة', async () => {
  vi.spyOn(desktop, 'isElectronRuntime').mockReturnValue(true)
  vi.spyOn(persistence, 'flushPendingDesktopSnapshots').mockResolvedValue()
  const takeBackup = vi.fn(async () => ['one.db', 'two.db'])
  vi.spyOn(desktop, 'desktopBackupNow').mockReturnValue(takeBackup)
  let release!: (revision: number) => void
  const setting = vi.fn(), write = vi.fn()
  const storage = desktopRestoreStorage(write)
  storage.prepareRestoreRevision = vi.fn(() => new Promise<number>(resolve => { release = resolve }))
  vi.spyOn(persistence, 'appStorage').mockReturnValue(storage)
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue(desktopRestoreStorage(setting))
  fireEvent.click(await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } })))
  await waitFor(() => expect(storage.prepareRestoreRevision).toHaveBeenCalledTimes(1))
  const prior = useRawDataStore.getState().customers
  useRawDataStore.setState({ customers: [{ id: 981, nameAr: 'تغيير أثناء التحضير' }] } as never)
  useRawDataStore.setState({ customers: prior })
  release(1)
  await waitFor(() => expect(useToast.getState().msg).toContain('تغيرت البيانات أو الإعدادات أثناء الاستعادة'))
  expect(takeBackup).not.toHaveBeenCalled(); expect(setting).not.toHaveBeenCalled(); expect(write).not.toHaveBeenCalled()
})

it('سطح المكتب يرفض الاستعادة عندما تفشل نسخة الأمان في العملية الرئيسية', async () => {
  vi.spyOn(desktop, 'isElectronRuntime').mockReturnValue(true)
  const flush = vi.spyOn(persistence, 'flushPendingDesktopSnapshots').mockResolvedValue()
  vi.spyOn(secure, 'flushSecureStorageWrites').mockResolvedValue()
  const pair = vi.fn(async () => ({ ok: false as const, error: 'قرص النسخ غير متاح' }))
  vi.spyOn(desktop, 'desktopBridge').mockReturnValue({ database: { checkRestoreReady: async () => true, restoreSnapshotPair: pair } } as never)
  const setting = vi.fn(), store = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue(desktopRestoreStorage(setting))
  vi.spyOn(persistence, 'appStorage').mockReturnValue(desktopRestoreStorage(store))
  fireEvent.click(await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } })))
  await waitFor(() => expect(useToast.getState().msg).toContain('قرص النسخ غير متاح'))
  expect(flush).toHaveBeenCalledTimes(1); expect(pair).toHaveBeenCalledTimes(1)
  expect(setting).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled()
  expect(restoreBarrier.restoreWriterBarrierActive()).toBe(false)
})

it('سطح المكتب يرفض الاستعادة عند نقص النسخ دون كتابة منفردة', async () => {
  vi.spyOn(desktop, 'isElectronRuntime').mockReturnValue(true)
  vi.spyOn(persistence, 'flushPendingDesktopSnapshots').mockResolvedValue()
  vi.spyOn(secure, 'flushSecureStorageWrites').mockResolvedValue()
  const pair = vi.fn(async () => ({ ok: false as const, error: 'لم تكتمل نسخة الأمان' }))
  vi.spyOn(desktop, 'desktopBridge').mockReturnValue({ database: { checkRestoreReady: async () => true, restoreSnapshotPair: pair } } as never)
  const setting = vi.fn(), store = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue(desktopRestoreStorage(setting))
  vi.spyOn(persistence, 'appStorage').mockReturnValue(desktopRestoreStorage(store))
  fireEvent.click(await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } })))
  await waitFor(() => expect(useToast.getState().msg).toContain('لم تكتمل نسخة الأمان'))
  expect(pair).toHaveBeenCalledTimes(1); expect(setting).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled()
})

it('تغيّر الحالة أثناء إعداد الزوج يمنع الإرسال قبل الاستعادة', async () => {
  vi.spyOn(desktop, 'isElectronRuntime').mockReturnValue(true)
  vi.spyOn(persistence, 'flushPendingDesktopSnapshots').mockResolvedValue()
  vi.spyOn(secure, 'flushSecureStorageWrites').mockResolvedValue()
  const pair = vi.fn()
  vi.spyOn(desktop, 'desktopBridge').mockReturnValue({ database: { checkRestoreReady: async () => true, restoreSnapshotPair: pair } } as never)
  const setting = vi.fn(), store = vi.fn(), settings = desktopRestoreStorage(setting)
  settings.prepareRestorePairItem = vi.fn(async (storeName, payloadJson, expectedRevision) => {
    useAppStore.setState({ fiscalYears: [...years, { ...years[0], id: 77 }] })
    return { storeName, payloadJson, expectedRevision }
  })
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue(settings)
  vi.spyOn(persistence, 'appStorage').mockReturnValue(desktopRestoreStorage(store))
  fireEvent.click(await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } })))
  await waitFor(() => expect(useToast.getState().msg).toContain('العمل متوقف أثناء الاستعادة'))
  expect(pair).not.toHaveBeenCalled(); expect(setting).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled()
})

it('يصرف المخزنين ويرسل الزوج الذري دون كتابة منفردة على سطح المكتب', async () => {
  const order: string[] = []
  vi.spyOn(desktop, 'isElectronRuntime').mockReturnValue(true)
  vi.spyOn(persistence, 'flushPendingDesktopSnapshots').mockImplementation(async () => { order.push('flush') })
  vi.spyOn(secure, 'flushSecureStorageWrites').mockImplementation(async () => { order.push('secure') })
  const pair = vi.fn(async () => { order.push('pair'); return { ok: false as const, error: 'فشل تجريبي' } })
  vi.spyOn(desktop, 'desktopBridge').mockReturnValue({ database: { checkRestoreReady: async () => true, restoreSnapshotPair: pair } } as never)
  const setting = vi.fn(), store = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue(desktopRestoreStorage(setting))
  vi.spyOn(persistence, 'appStorage').mockReturnValue(desktopRestoreStorage(store))
  fireEvent.click(await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } })))
  await waitFor(() => expect(useToast.getState().msg).toContain('فشل تجريبي'))
  expect(order).toEqual(['flush', 'secure', 'pair']); expect(setting).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled()
})

it('فشل تصريف الطوابير يمنع النسخ والكتابة قبل الاستعادة', async () => {
  vi.spyOn(desktop, 'isElectronRuntime').mockReturnValue(true)
  vi.spyOn(persistence, 'flushPendingDesktopSnapshots').mockRejectedValue(new Error('تعذر تصريف الحفظ'))
  const takeBackup = vi.fn(async () => ['one.db', 'two.db'])
  vi.spyOn(desktop, 'desktopBackupNow').mockReturnValue(takeBackup)
  const setting = vi.fn(), store = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue(desktopRestoreStorage(setting))
  vi.spyOn(persistence, 'appStorage').mockReturnValue(desktopRestoreStorage(store))
  fireEvent.click(await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } })))
  await waitFor(() => expect(useToast.getState().msg).toContain('تعذر تصريف الحفظ'))
  expect(takeBackup).not.toHaveBeenCalled(); expect(setting).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled()
})

it('تحجز الاستعادة بعد انتهاء إعادة ترطيب فعلية بدأت في مخزن البيانات', async () => {
  const persist = useRawDataStore.persist
  const oldStorage = persist.getOptions().storage
  let finish!: (value: null) => void
  const getItem = vi.fn(() => new Promise<null>(resolve => { finish = resolve }))
  persist.setOptions({ storage: { getItem, setItem: vi.fn(), removeItem: vi.fn() } })
  let releaseBarrier: (() => void) | undefined
  try {
    const hydration = persist.rehydrate()
    expect(getItem).toHaveBeenCalledTimes(1)
    let acquired = false
    const waiting = acquireBarrier(3000).then(release => { acquired = true; return release })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(acquired).toBe(false)
    expect(() => persist.rehydrate()).toThrow(/استعادة البيانات جارية/)
    finish(null); await hydration
    releaseBarrier = await waiting
    expect(acquired).toBe(true)
  } finally {
    releaseBarrier?.()
    persist.setOptions({ storage: oldStorage })
  }
})

it('استعادة JSON تنتظر كاتباً مقبولاً في النافذة قبل فحص النسخة أو الكتابة', async () => {
  const { enterRestoreSensitiveWriter, restoreWriterBarrierActive } = await import('../src/data/restoreWriterBarrier.ts')
  const leave = enterRestoreSensitiveWriter()!
  const setting = vi.fn(async () => { throw new Error('test failure') }), store = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue({ getItem: vi.fn(), setItem: setting, removeItem: vi.fn() })
  vi.spyOn(persistence, 'appStorage').mockReturnValue({ getItem: vi.fn(), setItem: store, removeItem: vi.fn() })
  try {
    const button = await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } }))
    fireEvent.click(button)
    expect(restoreWriterBarrierActive()).toBe(true)
    expect(setting).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled()
    leave()
    await waitFor(() => expect(setting).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('لا يحمي ذلك النوافذ الأخرى'))
    expect(restoreWriterBarrierActive()).toBe(true)
    expect(store).not.toHaveBeenCalled()
  } finally { leave() }
})

it('يرسل الزوج إلى العملية الرئيسية مع هوية الجلسة ويترك الكتابات مختومة بعد النجاح', async () => {
  vi.spyOn(desktop, 'isElectronRuntime').mockReturnValue(true)
  vi.spyOn(persistence, 'flushPendingDesktopSnapshots').mockResolvedValue()
  vi.spyOn(secure, 'flushSecureStorageWrites').mockResolvedValue()
  const pair = vi.fn(async (_input: { userId: number | null; pin: string; request: import('../src/data/desktopRestorePairTrial.ts').RestorePairRequest }) => ({ ok: true as const, results: [], replayed: false }))
  vi.spyOn(desktop, 'desktopBridge').mockReturnValue({ database: { checkRestoreReady: async () => true, restoreSnapshotPair: pair } } as never)
  const setting = vi.fn(), store = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue(desktopRestoreStorage(setting))
  vi.spyOn(persistence, 'appStorage').mockReturnValue(desktopRestoreStorage(store))
  fireEvent.click(await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } })))
  await waitFor(() => expect(pair).toHaveBeenCalledTimes(1))
  const sent = pair.mock.calls[0][0]
  expect(sent.pin).toBe('123456')
  expect(sent.request.snapshots.map(item => item.storeName)).toEqual(['shopsys-app', 'shopsys-data'])
  expect(setting).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled()
  expect(restoreBarrier.restoreLocalWritesAreSealed()).toBe(true)
})

it('نتيجة رد مفقود تبقي الحاجز مختوماً وتنبه للمراجعة بدلاً من إعادة المحاولة', async () => {
  vi.spyOn(desktop, 'isElectronRuntime').mockReturnValue(true)
  vi.spyOn(persistence, 'flushPendingDesktopSnapshots').mockResolvedValue()
  vi.spyOn(secure, 'flushSecureStorageWrites').mockResolvedValue()
  const pair = vi.fn(async () => { throw new Error('انقطع الرد') })
  vi.spyOn(desktop, 'desktopBridge').mockReturnValue({ database: { checkRestoreReady: async () => true, restoreSnapshotPair: pair } } as never)
  const setting = vi.fn(), store = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue(desktopRestoreStorage(setting))
  vi.spyOn(persistence, 'appStorage').mockReturnValue(desktopRestoreStorage(store))
  fireEvent.click(await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } })))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('انقطع الرد'))
  expect(restoreBarrier.restoreLocalWritesAreSealed()).toBe(true)
  expect(setting).not.toHaveBeenCalled(); expect(store).not.toHaveBeenCalled()
})

it('يرفض نافذة أخرى قبل ختم الكتّاب أو إرسال الزوج', async () => {
  vi.spyOn(desktop, 'isElectronRuntime').mockReturnValue(true)
  vi.spyOn(persistence, 'flushPendingDesktopSnapshots').mockResolvedValue()
  const pair = vi.fn()
  vi.spyOn(desktop, 'desktopBridge').mockReturnValue({ database: { checkRestoreReady: async () => { throw new Error('أغلق النوافذ الأخرى') }, restoreSnapshotPair: pair } } as never)
  const single = vi.fn()
  vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue(desktopRestoreStorage(single))
  vi.spyOn(persistence, 'appStorage').mockReturnValue(desktopRestoreStorage(single))
  fireEvent.click(await selectBackup(backup({ journal: [], treasuries: [] }, { state: { fiscalYears: years } })))
  await waitFor(() => expect(useToast.getState().msg).toContain('أغلق النوافذ الأخرى'))
  expect(pair).not.toHaveBeenCalled(); expect(restoreBarrier.restoreWriterBarrierActive()).toBe(false)
})
