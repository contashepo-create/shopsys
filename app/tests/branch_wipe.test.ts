/**
 * 1.0.80 — تصفير بيانات فرع (طلب المالك 2026-12-09).
 * القاعدة: كل سجل مختوم بالفرع (أو تابع لمستودعه/خزينته) يُحذف نهائيًا — العملاء/الموردون/
 * الموظفون الخاصون به، المستندات، المخزون، **والقيود** — ويبقى سجل الفرع (الاسم/العنوان/
 * المستودع/الخزينة) والمستخدمون والإعدادات وسجل التدقيق. الأرصدة الافتتاحية تُحذف فيبدأ
 * الفرع بصفر. الطرف المشترك مع فرع آخر يُحفظ. السجلات القديمة بلا ختم لا تُمسح. الحُرّاس:
 * رقم المالك + سبب + معاينة مطابقة، ولا تصفير مع قيد تحويل بين فروع أو داخل سنة مقفلة.
 * معرّفات ما حُذف لا تُعاد (idFloors)، وسجل التصفير يمنع المزامنة/اللقطة الأقدم من إحيائه.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseBackup } from '../src/core/backup.ts'
import type { JournalEntry } from '../src/core/ledger.ts'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { hashPin } from '../src/core/audit.ts'
import { reapplyBranchWipes, withoutWipedBranchRows, wipedBranchIds, type BranchWipeRecord } from '../src/core/branchWipe.ts'
import { mergeConcurrentSnapshots, newJournalEntries } from '../src/data/persistentStorage.ts'
import { listPreWipeBackups, readPreWipeBackup, clearPreWipeBackupsForTests, createPreWipeBackup } from '../src/data/preWipeBackup.ts'

/* يسمح باختبار «لا تصفير بلا نسخة احتياطية» (الوعد: لا تصفير إن تعذّر حفظ النسخة) */
vi.mock('../src/data/preWipeBackup.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/preWipeBackup.ts')>()
  return { ...actual, createPreWipeBackup: vi.fn(actual.createPreWipeBackup) }
})

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const branches = [
  { id: 1, nameAr: 'المركز', isMain: true, active: true, warehouseId: 11, treasuryCode: '1101', address: 'الرياض' },
  { id: 2, nameAr: 'فرع جدة', isMain: false, active: true, warehouseId: 22, treasuryCode: '2201', address: 'جدة', phone: '0500000000' },
]
const entry = (id: number, branchId?: number, extra: Record<string, unknown> = {}): JournalEntry => ({
  id, entryNumber: id, date: '2026-11-10', description: `قيد ${id}`, sourceType: 'manual', sourceId: null,
  ...(branchId != null ? { branchId } : {}), lines: [{ accountCode: '1101', debit: 100, credit: 0 }, { accountCode: '4101', debit: 0, credit: 100 }], ...extra,
}) as JournalEntry
const customer = (id: number, nameAr: string, branchId?: number) => ({ ...EMPTY_EXTENDED, id, nameAr, phone: '', creditLimitMinor: 0, notes: '', ...(branchId != null ? { branchId } : {}) }) as never
const sale = (id: number, customerId: number, branchId: number) => ({ id, saleNumber: `S-${id}`, customerId, branchId, date: '2026-11-10', items: [], totalMinor: 100, status: 'posted' }) as never
let pinHash = ''
beforeEach(async () => {
  clearPreWipeBackupsForTests(); vi.mocked(createPreWipeBackup).mockClear()
  pinHash = await hashPin('123456')
  useAppStore.setState({ ...app, fiscalYears: [] })
  useRawDataStore.setState({
    ...original, currentUserId: null, appUsers: [], loggedOut: false, ownerPinHash: pinHash, loginGuard: original.loginGuard,
    branches: branches as never, activeBranchId: null,
    warehouses: [{ id: 11, nameAr: 'مخزن المركز', branchId: 1, isMain: true }, { id: 22, nameAr: 'مخزن جدة', branchId: 2, isMain: false }] as never,
    treasuries: [{ code: '1101', nameAr: 'خزينة المركز', branchId: 1 }, { code: '2201', nameAr: 'خزينة جدة', branchId: 2 }] as never,
    customers: [customer(5, 'عميل جدة', 2), customer(6, 'عميل مشترك', 2), customer(7, 'عميل قديم بلا ختم')] as never,
    suppliers: [customer(3, 'مورد جدة', 2)] as never,
    employees: [{ id: 9, nameAr: 'موظف جدة', branchId: 2 }] as never,
    sales: [sale(1, 5, 2), sale(2, 6, 2), sale(3, 6, 1)] as never, // العميل 6 له مستند في المركز أيضًا ⇒ مشترك يُحفظ
    saleReturns: [] as never,
    journal: [entry(1, 1), entry(2, 2), entry(3, 2), entry(4), entry(5, 2)] as never,
    stockMoves: [{ id: 1, warehouseId: 22, itemId: 1, qty: 3, type: 'in' }] as never,
    branchOpeningBalances: { 2: { openingBalances: { '1101': 500 }, openingItems: {}, declaredCapitalMinor: null }, 1: { openingBalances: { '1101': 900 }, openingItems: {}, declaredCapitalMinor: null } } as never,
    idFloors: {}, branchWipeRecords: [], auditLog: [], projectDeletionRecords: [],
  } as never)
})
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app) })

describe('معاينة تصفير الفرع: ما يُمسح وما يُحفظ', () => {
  it('تُحصي المختوم بالفرع وما يتبع مستودعه، وتحفظ الطرف المشترك مع فرع آخر والقديم بلا ختم، وتذكر الأرصدة الافتتاحية', () => {
    const preview = S().previewBranchWipe(2)
    const count = (key: string) => preview.rows.find((row) => row.key === key)?.count ?? 0
    expect(count('journal')).toBe(3)
    expect(count('customers')).toBe(1)
    expect(count('suppliers')).toBe(1)
    expect(count('employees')).toBe(1)
    expect(count('sales')).toBe(2)
    expect(count('stockMoves')).toBe(1) // بلا ختم لكنه تابع لمستودع الفرع
    expect(preview.keptSharedPartyIds).toEqual({ customers: [6], suppliers: [] })
    expect(preview.openingBalancesPresent).toBe(true)
    expect(preview.blockers).toEqual([])
    expect(preview.rows.every((row) => row.label.length > 0)).toBe(true)
    // الفرع الرئيسي: القديم بلا ختم لا يُمسح حتى فيه
    const main = S().previewBranchWipe(1)
    expect(main.rows.find((row) => row.key === 'customers')).toBeUndefined()
    expect(main.rows.find((row) => row.key === 'journal')?.count).toBe(1)
    expect(S().branches.find((b) => b.id === 1)).toMatchObject({ nameAr: 'المركز' })
  })
  it('تمنع التصفير مع قيد تحويل بين فروع أو قيود داخل سنة مالية مقفلة للفرع', async () => {
    useRawDataStore.setState({ journal: [entry(2, 2, { interBranchTransferId: 77 }), entry(3, 2)] } as never)
    expect(S().previewBranchWipe(2).blockers[0]).toMatch(/تحويل بين فروع/)
    await expect(S().wipeBranchData(2, { reason: 'تجربة', ownerPin: '123456', expectedTotalRows: 99 })).rejects.toThrow(/تحويل بين فروع/)
    useRawDataStore.setState({ journal: [entry(2, 2, { date: '2025-06-01' }), entry(3, 2)] } as never)
    useAppStore.setState({ ...app, fiscalYears: [{ id: 1, nameAr: '2025', startDate: '2025-01-01', endDate: '2025-12-31', status: 'closed', branchId: 2 }] as never })
    expect(S().previewBranchWipe(2).blockers[0]).toMatch(/السنة المالية المقفلة «2025»/)
    // السنة مقفلة لفرع آخر لا تمنع
    useAppStore.setState({ ...app, fiscalYears: [{ id: 1, nameAr: '2025', startDate: '2025-01-01', endDate: '2025-12-31', status: 'closed', branchId: 1 }] as never })
    expect(S().previewBranchWipe(2).blockers).toEqual([])
  })
})

describe('تنفيذ التصفير: حذف ذرّي مع حفظ سجل الفرع وسجل تدقيق وأرضيات معرّفات', () => {
  it('يحذف بيانات الفرع فقط، ويحفظ الفرع والمستخدمين والإعدادات والطرف المشترك والقديم، ويصفّر الأرصدة الافتتاحية، ويمنع إعادة الترقيم', async () => {
    const preview = S().previewBranchWipe(2)
    const record = await S().wipeBranchData(2, { reason: 'بيانات تجريبية قبل التشغيل', ownerPin: '123456', expectedTotalRows: preview.totalRows })
    expect(record).toMatchObject({ branchId: 2, branchNameAr: 'فرع جدة', totalRows: preview.totalRows, by: expect.any(String) })
    expect(record.counts).toMatchObject({ journal: 3, customers: 1, sales: 2, stockMoves: 1 })
    const after = S()
    expect(after.journal.map((e) => e.id)).toEqual([1, 4]) // قيد المركز + القيد القديم بلا ختم
    expect(after.customers.map((c) => c.id).sort()).toEqual([6, 7]) // المشترك محفوظ والقديم محفوظ
    expect(after.suppliers).toEqual([])
    expect(after.employees).toEqual([])
    expect(after.sales.map((row) => row.id)).toEqual([3]) // مستند العميل المشترك في المركز باقٍ
    expect(after.stockMoves).toEqual([])
    expect(after.branchOpeningBalances?.[2]).toBeUndefined()
    expect(after.branchOpeningBalances?.[1]).toMatchObject({ openingBalances: { '1101': 900 } })
    expect(after.branches.find((b) => b.id === 2)).toMatchObject({ nameAr: 'فرع جدة', address: 'جدة', phone: '0500000000', warehouseId: 22, treasuryCode: '2201' })
    expect(after.warehouses.map((w) => w.id)).toEqual([11, 22])
    expect(after.treasuries).toHaveLength(2)
    expect(after.branchWipeRecords).toHaveLength(1)
    expect(after.auditLog.at(-1)?.title).toMatch(/تصفير بيانات فرع «فرع جدة»/)
    expect(after.auditLog.at(-1)?.title).toMatch(/بيانات تجريبية قبل التشغيل/)
    // أرضيات المعرّفات: القيد القادم لا يعاد لرقم محذوف (5 كان آخر المحذوف) والمورد الجديد بعد 3
    expect(after.idFloors).toMatchObject({ journal: 6, suppliers: 4, customers: 6, sales: 3 })
    expect(after.loginGuard).toEqual(original.loginGuard)
    // العميل المشترك (6) ما زال مختومًا بالفرع بحق (له مستند في المركز) ⇒ حذف الفرع نفسه يبقى ممنوعًا
    // حفاظًا على ذلك السجل؛ والفرع نفسه باقٍ بموقعه بعد التصفير
    expect(() => S().removeBranch(2)).toThrow(/سجلات تشغيلية/)
    expect(S().branches.find((b) => b.id === 2)).toMatchObject({ nameAr: 'فرع جدة', active: true })
    // وبلا طرف مشترك: فرع بلا أي سجل مختوم يصير قابلًا للحذف (السلوك القائم)
    useRawDataStore.setState({ customers: S().customers.filter((c) => c.id !== 6) } as never)
    expect(() => S().removeBranch(2)).not.toThrow()
    expect(S().branches.some((b) => b.id === 2)).toBe(false)
  })
  it('يرفض رقم المالك الخاطئ (مع تسجيل المحاولة)، والسبب الفارغ، والمعاينة المتقادمة، وغير المالك', async () => {
    const preview = S().previewBranchWipe(2)
    await expect(S().wipeBranchData(2, { reason: 'تجربة', ownerPin: '0000', expectedTotalRows: preview.totalRows })).rejects.toThrow(/غير صحيح/)
    expect(S().auditLog.at(-1)?.title).toMatch(/برقم مالك غير صحيح/)
    expect(S().branchWipeRecords).toEqual([])
    await expect(S().wipeBranchData(2, { reason: '   ', ownerPin: '123456', expectedTotalRows: preview.totalRows })).rejects.toThrow(/سبب التصفير/)
    await expect(S().wipeBranchData(2, { reason: 'تجربة', ownerPin: '123456', expectedTotalRows: preview.totalRows + 1 })).rejects.toThrow(/تغيّرت بيانات الفرع/)
    useRawDataStore.setState({ appUsers: [{ id: 1, nameAr: 'محاسب', roleId: 'accountant', pinHash: 'x', active: true }], currentUserId: 1 } as never)
    expect(() => S().previewBranchWipe(2)).toThrow(/للمالك فقط/)
    await expect(S().wipeBranchData(2, { reason: 'تجربة', ownerPin: '123456', expectedTotalRows: preview.totalRows })).rejects.toThrow(/للمالك فقط|لا تملك صلاحية/)
    expect(S().journal).toHaveLength(5)
  })
})

describe('المزامنة والاستعادة: سجل التصفير يمنع إحياء ما حُذف', () => {
  const wrap = (state: object) => JSON.stringify({ state })
  it('withoutWipedBranchRows يسقط صفوف الفروع المُصفَّرة فقط، وreapplyBranchWipes يعيد تطبيق السجلات على لقطة أقدم', () => {
    const record: BranchWipeRecord = { id: 1, branchId: 2, branchNameAr: 'فرع جدة', reason: 'تجربة', at: '2026-12-09T10:00:00', by: 'المالك', totalRows: 3, counts: {}, idFloors: { journal: 6 } }
    expect([...wipedBranchIds([record])]).toEqual([2])
    const snapshot = { journal: [entry(1, 1), entry(2, 2)], customers: [customer(5, 'جدة', 2), customer(7, 'قديم')], idFloors: {} }
    expect(withoutWipedBranchRows(snapshot, new Set([2])).journal.map((e) => e.id)).toEqual([1])
    expect(withoutWipedBranchRows(snapshot, new Set([2])).customers.map((c: { id: number }) => c.id)).toEqual([7])
    const stale = { journal: [entry(1, 1), entry(2, 2), entry(5, 2)], customers: [customer(5, 'جدة', 2)], branchWipeRecords: [], idFloors: { journal: 3 } }
    const reapplied = reapplyBranchWipes(stale, [record])
    expect(reapplied.journal.map((e) => e.id)).toEqual([1])
    expect(reapplied.customers).toEqual([])
    expect(reapplied.branchWipeRecords).toEqual([record])
    expect(reapplied.idFloors).toEqual({ journal: 6 })
    expect(reapplyBranchWipes(stale, [])).toBe(stale)
  })
  it('الدمج ثلاثي الأطراف بعد تصفير: يحذف صفوف الفرع التي لم تتغير عند الطرف الآخر ويُبقي السجل، وحارس الحفظ لا يرى إسقاط دفتر', async () => {
    const base = { journal: [entry(1, 1), entry(2, 2), entry(5, 2)], customers: [customer(5, 'جدة', 2), customer(7, 'قديم')], branches, branchWipeRecords: [], idFloors: {} }
    const preview = S().previewBranchWipe(2)
    await S().wipeBranchData(2, { reason: 'تجربة', ownerPin: '123456', expectedTotalRows: preview.totalRows })
    const local = { ...base, journal: S().journal, customers: S().customers, branchWipeRecords: S().branchWipeRecords, idFloors: S().idFloors }
    const merged = JSON.parse(mergeConcurrentSnapshots(wrap(base), wrap(local), wrap(base))).state
    expect(merged.journal.map((e: { id: number }) => e.id)).toEqual([1, 4])
    expect(merged.branchWipeRecords).toHaveLength(1)
    expect(merged.idFloors.journal).toBe(6)
    expect(() => newJournalEntries(wrap(local), wrap(base))).not.toThrow()
    expect(() => newJournalEntries(wrap({ ...base, journal: [entry(1, 1)] }), wrap(base))).toThrow(/تسقط قيوداً/)
  })
})

describe('النسخة الاحتياطية التلقائية قبل التصفير والتراجع عنه', () => {
  it('قبل كل تصفير تُحفظ نسخة كاملة بصيغة النسخ المعتمدة تحوي بيانات ما قبل الحذف، ويرتبط بها السجل', async () => {
    const preview = S().previewBranchWipe(2)
    const record = await S().wipeBranchData(2, { reason: 'تجربة', ownerPin: '123456', expectedTotalRows: preview.totalRows })
    const list = await listPreWipeBackups()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ branchId: 2, branchNameAr: 'فرع جدة', totalRows: preview.totalRows })
    expect(list[0].bytes).toBeGreaterThan(100)
    expect(record.preWipeBackupId).toBe(list[0].id)
    expect(S().auditLog.at(-1)?.title).toMatch(/نسخة احتياطية سابقة محفوظة/)
    const raw = await readPreWipeBackup(record.preWipeBackupId!)
    expect(raw).toBeTruthy()
    const backup = parseBackup(raw!)
    const before = backup.data.store as { journal: { id: number }[]; customers: unknown[]; branches: { id: number }[] }
    expect(before.journal.map((e) => e.id)).toEqual([1, 2, 3, 4, 5]) // القيود الخمسة قبل الحذف
    expect(before.customers).toHaveLength(3)
    expect(before.branches.map((b) => b.id)).toEqual([1, 2])
  })
  it('تعذّر حفظ النسخة الاحتياطية يمنع التصفير ولا يمسّ شيئًا', async () => {
    const preview = S().previewBranchWipe(2)
    vi.mocked(createPreWipeBackup).mockRejectedValueOnce(new Error('QuotaExceeded'))
    await expect(S().wipeBranchData(2, { reason: 'تجربة', ownerPin: '123456', expectedTotalRows: preview.totalRows })).rejects.toThrow(/تعذّر حفظ النسخة الاحتياطية قبل التصفير .* QuotaExceeded/)
    expect(S().journal).toHaveLength(5)
    expect(S().branchWipeRecords).toEqual([])
  })
  it('فشل الكتابة في IndexedDB (لا غيابه) خطأ يُرمى — لا يسقط إلى نسخة الذاكرة', async () => {
    // قاعدة موجودة تُفتح، لكن الكتابة فيها تفشل (حصة/عطل): النسخة لم تُحفظ فعلًا
    const failingStore = { put() { throw new Error('QuotaExceededError') }, get() { throw new Error('x') }, getAll() { throw new Error('x') }, delete() { throw new Error('x') } }
    const fakeTx = { objectStore: () => failingStore, oncomplete: null, onerror: null, onabort: null }
    const fakeDb = { close() {}, transaction: () => fakeTx }
    const fakeRequest: { result: unknown; onupgradeneeded: null; onsuccess: ((ev: Event) => void) | null; onerror: null; onblocked: null } = { result: fakeDb, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null }
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { open: () => { setTimeout(() => fakeRequest.onsuccess?.(new Event('success')), 0); return fakeRequest } } })
    try {
      await expect(createPreWipeBackup({ appState: {}, storeState: {}, appDataVersion: 1, shopName: 'متجر', branchId: 2, branchNameAr: 'فرع جدة', totalRows: 3 })).rejects.toThrow(/فشل حفظ النسخة الاحتياطية في قاعدة التخزين/)
      expect(await listPreWipeBackups()).toEqual([])
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor)
      else delete (globalThis as { indexedDB?: unknown }).indexedDB
    }
  })
  it('تعذّر فتح قاعدة التخزين (لا غيابها) يمنع النسخة أيضًا — لا سقوط إلى الذاكرة', async () => {
    const fakeRequest: { result: unknown; onupgradeneeded: null; onsuccess: null; onerror: ((ev: Event) => void) | null; onblocked: null } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null }
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { open: () => { setTimeout(() => fakeRequest.onerror?.(new Event('error')), 0); return fakeRequest } } })
    try {
      await expect(createPreWipeBackup({ appState: {}, storeState: {}, appDataVersion: 1, shopName: 'متجر', branchId: 2, branchNameAr: 'فرع جدة', totalRows: 3 })).rejects.toThrow(/فتح القاعدة/)
      expect(await listPreWipeBackups()).toEqual([])
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor)
      else delete (globalThis as { indexedDB?: unknown }).indexedDB
    }
  })
  it('نجاح الكتابة في IndexedDB يُميَّز عن غيابه: لا نسخة ذاكرة موازية، ويُطرح الأقدم', async () => {
    // متجر وهمي يحتفظ بالسجلات ويستدعي onsuccess/oncomplete فعليًا
    const rows = new Map<string, { id: string }>()
    const req = <T,>(result: T) => ({ result, onsuccess: null as null | (() => void) })
    const fire = (r: { onsuccess: null | (() => void) }) => { setTimeout(() => r.onsuccess?.(), 0) }
    const okStore = {
      put: (row: { id: string }) => { rows.set(row.id, row); const r = req(row.id); fire(r); return r },
      get: (id: string) => { const r = req(rows.get(id)); fire(r); return r },
      getAll: () => { const r = req([...rows.values()]); fire(r); return r },
      delete: (id: string) => { rows.delete(id); const r = req(undefined); fire(r); return r },
    }
    const tx = { objectStore: () => okStore, oncomplete: null as null | (() => void), onerror: null, onabort: null }
    // كالمتصفح: نجاح الطلب يسبق اكتمال المعاملة
    const db = { close() {}, transaction: () => { setTimeout(() => tx.oncomplete?.(), 5); return tx } }
    const fakeRequest: { result: unknown; onupgradeneeded: null; onsuccess: ((ev: Event) => void) | null; onerror: null; onblocked: null } = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null }
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { open: () => { setTimeout(() => fakeRequest.onsuccess?.(new Event('success')), 0); return fakeRequest } } })
    try {
      for (let i = 0; i < 12; i++) await createPreWipeBackup({ appState: {}, storeState: {}, appDataVersion: 1, shopName: 'متجر', branchId: 2, branchNameAr: 'فرع جدة', totalRows: 3, now: `2026-12-${String(i + 1).padStart(2, '0')}T10:00:00.000Z` })
      expect([...rows.keys()]).toHaveLength(10) // طرح الأقدم يعمل فعلًا بعد نجاح الكتابة
      expect(await listPreWipeBackups()).toHaveLength(10)
      expect((await listPreWipeBackups())[0]?.at).toBe('2026-12-12T10:00:00.000Z')
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor)
      else delete (globalThis as { indexedDB?: unknown }).indexedDB
    }
  })
  it('سجل موسوم «مراجَع» (استعادة نسخة أقدم) لا يُطبَّق على لقطة سحابة تحمله، ووسم التراجع ينتقل إليها', () => {
    const record: BranchWipeRecord = { id: 1, branchId: 2, branchNameAr: 'فرع جدة', reason: 'تجربة', at: '2026-12-09T10:00:00', by: 'المالك', totalRows: 2, counts: {}, idFloors: { journal: 3 } }
    expect([...wipedBranchIds([{ ...record, rolledBack: true }])]).toEqual([])
    const incoming = { journal: [entry(1, 1), entry(2, 2)], customers: [customer(5, 'جدة', 2)], branchWipeRecords: [record], idFloors: {} }
    const out = reapplyBranchWipes(incoming, [{ ...record, rolledBack: true, rolledBackAt: '2026-12-10T09:00:00' }])
    expect(out.journal.map((e) => e.id)).toEqual([1, 2]) // بيانات الفرع المستعادة لا تُحذف مجددًا
    expect(out.customers.map((c: { id: number }) => c.id)).toEqual([5])
    expect(out.branchWipeRecords).toEqual([{ ...record, rolledBack: true, rolledBackAt: '2026-12-10T09:00:00' }])
    expect(out.idFloors).toEqual({ journal: 3 })
  })
})
