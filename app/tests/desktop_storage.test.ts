import { describe, expect, it, vi } from 'vitest'
import { DesktopStateStorage, mergeConcurrentSnapshots, newAuditEvents, newJournalEntries, snapshotIdempotencyKey, appStorage, settingsAppStorage, registerExternalSnapshotApplier } from '../src/data/persistentStorage.ts'
import { encryptLegacySnapshotForTest } from './legacy_snapshot_fixture.ts'
import type { DesktopDatabaseBridge, DesktopSnapshot } from '../src/data/desktopBridge.ts'

function fakeDatabase() {
  const rows = new Map<string, { revision: number; payloadJson: string; updatedAt: string }>()
  const calls: Array<{ expectedRevision: number; payloadJson: string }> = []
  const database: DesktopDatabaseBridge = {
    getSnapshot: async (storeName): Promise<DesktopSnapshot> => {
      const row = rows.get(storeName)
      return row
        ? { storeName, revision: row.revision, payloadJson: row.payloadJson, updatedAt: row.updatedAt }
        : { storeName, revision: 0, payloadJson: null, updatedAt: null }
    },
    saveSnapshot: async ({ storeName, expectedRevision, payloadJson }) => {
      const current = rows.get(storeName)
      const revision = current?.revision ?? 0
      if (revision !== expectedRevision) throw new Error('تعارض إصدار قاعدة البيانات')
      const updatedAt = new Date().toISOString()
      rows.set(storeName, { revision: revision + 1, payloadJson, updatedAt })
      calls.push({ expectedRevision, payloadJson })
      return { revision: revision + 1, updatedAt }
    },
    deleteSnapshot: async ({ storeName, expectedRevision }) => {
      const revision = rows.get(storeName)?.revision ?? 0
      if (revision !== expectedRevision) throw new Error('تعارض إصدار قاعدة البيانات')
      rows.delete(storeName)
      return { revision: 0, updatedAt: new Date().toISOString() }
    },
    enqueueOutbox: async () => ({ created: true }),
    claimOutbox: async () => [],
    completeOutbox: async () => ({ updated: true }),
    integrityCheck: async () => ({ ok: true, message: 'ok' }),
    schemaVersion: async () => 1,
  }
  return { database, calls, rows }
}

describe('جسر تخزين Zustand إلى SQLite', () => {
  it('يحفظ لقطة الاستعادة بالمراجعة المحضرة عندما لا يوجد تعارض', async () => {
    const { database, rows } = fakeDatabase()
    const storage = new DesktopStateStorage(database, null)
    await storage.setItem('restore-success-test', '{"state":{"a":1}}')
    const revision = await storage.prepareRestoreRevision('restore-success-test')
    await storage.setRestoreItem('restore-success-test', '{"state":{"a":2}}', revision)
    expect(rows.get('restore-success-test')).toMatchObject({ revision: 2, payloadJson: '{"state":{"a":2}}' })
  })

  it('يرفض الاستعادة عند كتابة متزامنة دون دمج حتى مع تطابق الحمولة القديمة', async () => {
    const { database, rows, calls } = fakeDatabase()
    const restore = new DesktopStateStorage(database, null), other = new DesktopStateStorage(database, null)
    await restore.setItem('restore-test', '{"state":{"a":1}}')
    const revision = await restore.prepareRestoreRevision('restore-test')
    await other.setItem('restore-test', '{"state":{"a":1,"b":2}}')
    const count = calls.length
    await expect(restore.setRestoreItem('restore-test', '{"state":{"a":1}}', revision)).rejects.toThrow('تعارض إصدار')
    expect(calls).toHaveLength(count)
    expect(rows.get('restore-test')?.payloadJson).toBe('{"state":{"a":1,"b":2}}')
  })

  it('يرفض الاستعادة إذا تغيرت المراجعة المخزنة بعد التحضير', async () => {
    const { database, rows } = fakeDatabase()
    const restore = new DesktopStateStorage(database, null), other = new DesktopStateStorage(database, null)
    const revision = await restore.prepareRestoreRevision('restore-refresh-test')
    await other.setItem('restore-refresh-test', '{"state":{"a":2}}')
    await restore.refresh('restore-refresh-test')
    await expect(restore.setRestoreItem('restore-refresh-test', '{"state":{"a":3}}', revision)).rejects.toThrow('تغير إصدار المخزن')
    expect(rows.get('restore-refresh-test')?.payloadJson).toBe('{"state":{"a":2}}')
  })

  it('لا يؤجل رفض الجلسة أو يعتبره نجاحاً في الاستعادة', async () => {
    const { database } = fakeDatabase()
    const storage = new DesktopStateStorage(database, null)
    const revision = await storage.prepareRestoreRevision('restore-auth-test')
    const save = vi.spyOn(database, 'saveSnapshot').mockRejectedValue(new Error('يلزم تسجيل الدخول قبل تنفيذ هذه العملية'))
    await expect(storage.setRestoreItem('restore-auth-test', '{"state":{}}', revision)).rejects.toThrow('يلزم تسجيل الدخول')
    save.mockClear()
    await storage.flushDeferredWrites()
    expect(save).not.toHaveBeenCalled()
  })

  it('لا يبدأ الاستعادة إذا كانت كتابة قد تأجلت قبل دخول المستخدم', async () => {
    const { database } = fakeDatabase()
    const storage = new DesktopStateStorage(database, null)
    vi.spyOn(database, 'saveSnapshot').mockRejectedValue(new Error('يلزم تسجيل الدخول قبل تنفيذ هذه العملية'))
    await storage.setItem('restore-deferred-test', '{"state":{}}')
    await expect(storage.prepareRestoreRevision('restore-deferred-test')).rejects.toThrow('كتابة مؤجلة')
  })

  it('ينشئ مفتاح منع تكرار ثابتاً يتغير مع الإصدار أو المحتوى', async () => {
    const first = await snapshotIdempotencyKey('shopsys-data', 0, '{"a":1}')
    expect(first).toBe(await snapshotIdempotencyKey('shopsys-data', 0, '{"a":1}'))
    expect(first).not.toBe(await snapshotIdempotencyKey('shopsys-data', 1, '{"a":1}'))
    expect(first).not.toBe(await snapshotIdempotencyKey('shopsys-data', 0, '{"a":2}'))
  })

  it('يستخرج أحداث التدقيق الجديدة فقط من حمولة Zustand', () => {
    const previous = JSON.stringify({ state: { auditLog: [{ id: 1, at: '2026-09-25T08:00:00.000Z', user: 'المالك', kind: 'auth', title: 'دخول' }] } })
    const next = JSON.stringify({ state: { auditLog: [
      { id: 1, at: '2026-09-25T08:00:00.000Z', user: 'المالك', kind: 'auth', title: 'دخول' },
      { id: 2, at: '2026-09-25T08:01:00.000Z', user: 'محاسب', kind: 'journal', title: 'قيد', refKey: 'entry:9' },
    ] } })
    expect(newAuditEvents(next, previous)).toEqual([{ id: 2, at: '2026-09-25T08:01:00.000Z', user: 'محاسب', kind: 'journal', title: 'قيد', refKey: 'entry:9' }])
  })

  it('يستخرج القيود الجديدة مع مراكز التكلفة من حمولة Zustand', () => {
    const previous = JSON.stringify({ state: { journal: [{ id: 1, lines: [{ accountCode: '5108', debit: 100, credit: 0 }] }] } })
    const next = JSON.stringify({ state: { journal: [
      { id: 1, lines: [{ accountCode: '5108', debit: 100, credit: 0 }] },
      { id: 2, entryNumber: 2, date: '2026-09-25', description: 'مصروف مركز', sourceType: 'manual', sourceId: null, createdBy: 'المالك', createdAt: '2026-09-25T08:00:00.000Z', reversedByEntryId: null, reversesEntryId: null, lines: [
        { accountCode: '5108', debit: 200, credit: 0, costCenterId: 4 },
        { accountCode: '1101', debit: 0, credit: 200 },
      ] },
    ] } })
    expect(newJournalEntries(next, previous)).toMatchObject([{ id: 2, lines: [{ accountCode: '5108', debit: 200, costCenterId: 4 }, { accountCode: '1101', credit: 200 }] }])
  })

  it('يحفظ ويقرأ اللقطة بإصدار متزايد ويحذفها ذرياً', async () => {
    const { database, calls } = fakeDatabase()
    const storage = new DesktopStateStorage(database, null)

    expect(await storage.getItem('shopsys-data')).toBeNull()
    await storage.setItem('shopsys-data', '{"version":1}')
    await storage.setItem('shopsys-data', '{"version":2}')

    expect(calls).toEqual([
      { expectedRevision: 0, payloadJson: '{"version":1}' },
      { expectedRevision: 1, payloadJson: '{"version":2}' },
    ])
    expect(await storage.getItem('shopsys-data')).toBe('{"version":2}')
    await storage.removeItem('shopsys-data')
    expect(await storage.getItem('shopsys-data')).toBeNull()
  })

  it('يحفظ اللقطات الجديدة كنص عادي حتى مع توافر مفتاح الجهاز', async () => {
    const { database, calls } = fakeDatabase()
    const keyLoader = vi.fn(async () => new Uint8Array(32).fill(7))
    const storage = new DesktopStateStorage(database, null, keyLoader)
    const payload = '{"state":{"plain":true}}'

    await storage.setItem('shopsys-data', payload)

    expect(calls).toEqual([{ expectedRevision: 0, payloadJson: payload }])
    expect(keyLoader).not.toHaveBeenCalled()
  })

  it('يفك لقطة enc:v1 القديمة ثم يرحّلها تلقائياً إلى SQLite كنص عادي', async () => {
    const { database, calls, rows } = fakeDatabase()
    const key = new Uint8Array(32).fill(9)
    const payload = '{"state":{"legacyBalance":42}}'
    const encrypted = await encryptLegacySnapshotForTest(payload, key)
    rows.set('shopsys-data', { revision: 4, payloadJson: encrypted, updatedAt: '2026-10-14T20:00:00.000Z' })
    const storage = new DesktopStateStorage(database, null, async () => key)

    await expect(storage.getItem('shopsys-data')).resolves.toBe(payload)

    expect(calls).toEqual([{ expectedRevision: 4, payloadJson: payload }])
    expect(rows.get('shopsys-data')).toMatchObject({ revision: 5, payloadJson: payload })
  })

  it('مفتاح قديم خاطئ لا يكتب فوق اللقطة ولا يسمح بالحفظ الافتراضي', async () => {
    const { database, calls, rows } = fakeDatabase()
    const payload = await encryptLegacySnapshotForTest('{"state":{"keep":true}}', new Uint8Array(32).fill(1))
    rows.set('shopsys-data', { revision: 2, payloadJson: payload, updatedAt: '2026-10-14T20:00:00.000Z' })
    const storage = new DesktopStateStorage(database, null, async () => new Uint8Array(32).fill(2))

    await expect(storage.getItem('shopsys-data')).rejects.toThrow('المفتاح لا يطابقها')
    await expect(storage.setItem('shopsys-data', '{"state":{}}')).rejects.toThrow('منع الحفظ')
    expect(calls).toHaveLength(0)
    expect(rows.get('shopsys-data')?.payloadJson).toBe(payload)
  })

  it('ينقل التخزين القديم إلى SQLite قبل حذف نسخته', async () => {
    const { database, calls } = fakeDatabase()
    let legacyPayload: string | null = '{"legacy":true}'
    const legacyStorage = {
      getItem: async () => legacyPayload,
      setItem: async (_name: string, value: string) => { legacyPayload = value },
      removeItem: async () => { legacyPayload = null },
    }
    const storage = new DesktopStateStorage(database, legacyStorage)

    expect(await storage.getItem('shopsys-data')).toBe('{"legacy":true}')
    expect(legacyPayload).toBeNull()
    expect(calls).toEqual([{ expectedRevision: 0, payloadJson: '{"legacy":true}' }])
  })

  it('يدمج تعديلات متزامنة على حقول مستقلة بدلاً من إسقاط إحداها', async () => {
    const { database } = fakeDatabase()
    const first = new DesktopStateStorage(database, null)
    const second = new DesktopStateStorage(database, null)
    const base = JSON.stringify({ state: { left: 1, right: 1 } })
    await first.setItem('shopsys-data', base)
    await second.getItem('shopsys-data')

    await first.setItem('shopsys-data', JSON.stringify({ state: { left: 2, right: 1 } }))
    await second.setItem('shopsys-data', JSON.stringify({ state: { left: 1, right: 2 } }))

    const reader = new DesktopStateStorage(database, null)
    expect(JSON.parse((await reader.getItem('shopsys-data'))!)).toEqual({ state: { left: 2, right: 2 } })
  })

  it('يدمج تعديلين مستقلين على حقلي السجل نفسه داخل قائمة ذات معرّفات مستقرة', () => {
    const base = JSON.stringify({ state: { rows: [{ id: 7, title: 'قديم', note: 'قديم' }] } })
    const local = JSON.stringify({ state: { rows: [{ id: 7, title: 'قديم', note: 'ملاحظة محلية' }] } })
    const remote = JSON.stringify({ state: { rows: [{ id: 7, title: 'عنوان أحدث', note: 'قديم' }] } })
    expect(JSON.parse(mergeConcurrentSnapshots(base, local, remote))).toEqual({
      state: { rows: [{ id: 7, title: 'عنوان أحدث', note: 'ملاحظة محلية' }] },
    })
  })

  it('يدمج إضافات متزامنة لقائمة سجلات ذات معرّفات مستقرة', () => {
    const base = JSON.stringify({ state: { rows: [{ id: 1, value: 'old' }] } })
    const local = JSON.stringify({ state: { rows: [{ id: 1, value: 'old' }, { id: 2, value: 'local' }] } })
    const remote = JSON.stringify({ state: { rows: [{ id: 1, value: 'old' }, { id: 3, value: 'remote' }] } })
    expect(JSON.parse(mergeConcurrentSnapshots(base, local, remote))).toEqual({
      state: { rows: [{ id: 1, value: 'old' }, { id: 3, value: 'remote' }, { id: 2, value: 'local' }] },
    })
  })

  it('يرفض التعديلين المتزامنين على الحقل نفسه بدلاً من الكتابة فوق تعديل أحدث', () => {
    const base = JSON.stringify({ state: { owner: 'base' } })
    const local = JSON.stringify({ state: { owner: 'local' } })
    const remote = JSON.stringify({ state: { owner: 'remote' } })
    expect(() => mergeConcurrentSnapshots(base, local, remote)).toThrow('تعارض تعديل متزامن')
  })

  it('لا يكتب فوق لقطة أحدث من نافذة أخرى', async () => {
    const { database } = fakeDatabase()
    const first = new DesktopStateStorage(database, null)
    const second = new DesktopStateStorage(database, null)

    await second.getItem('shopsys-data')
    await first.setItem('shopsys-data', '{"owner":"first"}')
    await expect(second.setItem('shopsys-data', '{"owner":"stale"}')).rejects.toThrow('تعارض')
    expect(await first.getItem('shopsys-data')).toBe('{"owner":"first"}')
  })
})


describe('تفريغ كتابة الواجهة قبل التحديث', () => {
  it('ينتظر كل الكتابات المتسلسلة ويوقف الكتابات الجديدة حتى استئناف العمل', async () => {
    const { database, calls } = fakeDatabase()
    const storage = new DesktopStateStorage(database, null)
    const a = storage.setItem('shopsys-data', '{"state":{"balance":1}}')
    const b = storage.setItem('shopsys-data', '{"state":{"balance":2}}')
    await storage.flush()
    await Promise.all([a, b])
    expect(calls).toHaveLength(2)
    await expect(storage.setItem('shopsys-data', '{"state":{}}')).rejects.toThrow('إغلاق')
    await expect(storage.removeItem('shopsys-data')).rejects.toThrow('إغلاق')
    storage.resume()
    await storage.setItem('shopsys-data', '{"state":{"balance":3}}')
    expect(calls).toHaveLength(3)
  })

  it('تعطّل لقطة الإعدادات لا يمنع ترحيل فاتورة وحفظ لقطة الأعمال', async () => {
    const { database } = fakeDatabase()
    const save = database.saveSnapshot.bind(database)
    database.saveSnapshot = async (input) => {
      if (input.storeName === 'shopsys-app') throw new Error('تعذّر حفظ إعداد مستقل')
      return save(input)
    }
    const storage = new DesktopStateStorage(database, null)
    await storage.setItem('shopsys-data', '{"state":{"sales":[1]}}')
    await expect(storage.setItem('shopsys-app', '{"state":{"setup":{}}}')).rejects.toThrow('تعذّر حفظ إعداد مستقل')
    await expect(storage.drain('shopsys-data')).resolves.toBeUndefined()
    await expect(storage.drain()).rejects.toThrow('shopsys-app: تعذّر حفظ إعداد مستقل')
  })

  it('فشل حفظ لقطة لا يُبتلع عند طلب إغلاق/تحديث؛ يمكن إعادة المحاولة', async () => {
    const { database } = fakeDatabase()
    const save = database.saveSnapshot
    database.saveSnapshot = async () => { throw new Error('disk full') }
    const storage = new DesktopStateStorage(database, null)
    await expect(storage.setItem('shopsys-data', '{"state":{}}')).rejects.toThrow('disk full')
    // قراءة لاحقة ناجحة لا يجوز أن تخفي فشل الكتابة السابقة.
    await storage.getItem('shopsys-data')
    await expect(storage.flush()).rejects.toThrow('disk full')
    storage.resume()
    database.saveSnapshot = save
    await storage.setItem('shopsys-data', '{"state":{"balance":3}}')
    await expect(storage.flush()).resolves.toBeUndefined()
  })
})


it('flush يضم مخزن الإعدادات shopsys-app ومخزن الأعمال shopsys-data معاً', async () => {
  const { database, calls } = fakeDatabase()
  let onFlush: () => Promise<void> = async () => { throw new Error('لم يُسجّل الجسر') }
  let onResume: () => void = () => undefined
  const previous = window.shopsysDesktop
  window.shopsysDesktop = { runtime: 'electron', database, persistence: {
    onFlush: listener => { onFlush = listener }, onResume: listener => { onResume = listener },
  } }
  try {
    const settings = settingsAppStorage(), data = appStorage()
    expect(settingsAppStorage()).toBe(settings)
    expect(appStorage()).toBe(data)
    const a = settings.setItem('shopsys-app', '{"state":{"setup":{"completed":true}}}')
    const b = data.setItem('shopsys-data', '{"state":{"balance":54321}}')
    await onFlush()
    await Promise.all([a, b])
    expect(calls).toHaveLength(2)
    await expect(settings.setItem('shopsys-app', '{}')).rejects.toThrow('إغلاق')
    await expect(data.setItem('shopsys-data', '{}')).rejects.toThrow('إغلاق')
    onResume()
    await settings.setItem('shopsys-app', '{"state":{"setup":{"completed":false}}}')
    await data.setItem('shopsys-data', '{"state":{"balance":54322}}')
    expect(calls).toHaveLength(4)
  } finally { window.shopsysDesktop = previous }
})

describe('التحديث اللحظي في النوافذ المستقلة', () => {
  it('بثّ «تغيّرت اللقطة» من نافذة أخرى يُبطل الذاكرة وينبّه المتجر فتتحدث الحالة دون إعادة فتح', async () => {
    const { database } = fakeDatabase()
    const satellite = new DesktopStateStorage(database, null)
    const other = new DesktopStateStorage(database, null)
    /* محاكاة مطبّق المتجر المسجّل عبر registerExternalSnapshotApplier (repo/app stores) */
    const notified: string[] = []
    const applier = (storeName: string) => { notified.push(storeName) }
    registerExternalSnapshotApplier(applier)
    {
      await satellite.getItem('shopsys-data') // النافذة تفتح وتثبّت لقطتها (rev 0)
      await other.setItem('shopsys-data', '{"state":{"kpi":42}}')
      expect(await satellite.getItem('shopsys-data')).toBe(null) // لقطتها القديمة كما هي

      satellite.handleExternalChange('shopsys-data') // وصول broadcast من العملية الرئيسية
      await satellite.drain('shopsys-data')
      await vi.waitFor(() => expect(notified).toContain('shopsys-data'))
      expect(await satellite.getItem('shopsys-data')).toBe('{"state":{"kpi":42}}')
    }
  })

  it('يرفض تحضير الاستعادة حتى ينتهي تطبيق لقطة النافذة الأخرى', async () => {
    const { database } = fakeDatabase()
    const storage = new DesktopStateStorage(database, null), other = new DesktopStateStorage(database, null)
    let finish!: () => void
    let started = false
    const applying = new Promise<void>(resolve => { finish = resolve })
    registerExternalSnapshotApplier(name => { if (name === 'apply-pending-test') { started = true; return applying } })
    await storage.getItem('apply-pending-test')
    await other.setItem('apply-pending-test', '{"state":{"value":1}}')
    storage.handleExternalChange('apply-pending-test')
    await vi.waitFor(() => expect(started).toBe(true))
    await expect(storage.prepareRestoreRevision('apply-pending-test')).rejects.toThrow('لم يكتمل تطبيق تحديث')
    finish()
    await vi.waitFor(async () => expect(await storage.prepareRestoreRevision('apply-pending-test')).toBe(1))
  })

  it('يرفض تحضير الاستعادة بعد فشل مطبّق التحديث الخارجي', async () => {
    const { database } = fakeDatabase()
    const storage = new DesktopStateStorage(database, null), other = new DesktopStateStorage(database, null)
    let started = false
    registerExternalSnapshotApplier(name => { if (name === 'apply-failed-test') { started = true; return Promise.reject(new Error('apply failed')) } })
    await storage.getItem('apply-failed-test')
    await other.setItem('apply-failed-test', '{"state":{"value":1}}')
    storage.handleExternalChange('apply-failed-test')
    await vi.waitFor(() => expect(started).toBe(true))
    await expect(storage.prepareRestoreRevision('apply-failed-test')).rejects.toThrow('تعذّر تطبيقه')
  })

  it('فشل قراءة التحديث الخارجي يمنع الاستعادة حتى لو نجحت قراءة لاحقة', async () => {
    const { database } = fakeDatabase()
    const storage = new DesktopStateStorage(database, null), other = new DesktopStateStorage(database, null)
    await storage.getItem('apply-read-failed-test')
    await other.setItem('apply-read-failed-test', '{"state":{"value":1}}')
    const originalRead = database.getSnapshot
    database.getSnapshot = vi.fn().mockRejectedValue(new Error('read failed'))
    storage.handleExternalChange('apply-read-failed-test')
    await storage.drain('apply-read-failed-test')
    database.getSnapshot = originalRead
    await expect(storage.getItem('apply-read-failed-test')).resolves.toContain('value')
    await expect(storage.prepareRestoreRevision('apply-read-failed-test')).rejects.toThrow('تعذّر تطبيقه')
  })

  it('ينتظر اكتمال كل الإشعارات المتداخلة قبل تحضير الاستعادة', async () => {
    const { database } = fakeDatabase()
    const storage = new DesktopStateStorage(database, null), other = new DesktopStateStorage(database, null)
    const finishes: (() => void)[] = []
    registerExternalSnapshotApplier(name => { if (name === 'apply-overlap-test') return new Promise<void>(resolve => { finishes.push(resolve) }) })
    await storage.getItem('apply-overlap-test')
    await other.setItem('apply-overlap-test', '{"state":{"value":1}}')
    storage.handleExternalChange('apply-overlap-test')
    await vi.waitFor(() => expect(finishes).toHaveLength(1))
    await other.setItem('apply-overlap-test', '{"state":{"value":2}}')
    storage.handleExternalChange('apply-overlap-test')
    await vi.waitFor(() => expect(finishes).toHaveLength(2))
    finishes[0]()
    await expect(storage.prepareRestoreRevision('apply-overlap-test')).rejects.toThrow('لم يكتمل تطبيق تحديث')
    finishes[1]()
    await vi.waitFor(async () => expect(await storage.prepareRestoreRevision('apply-overlap-test')).toBe(2))
  })

  it('إخطار بلا تغيير فعلي في القاعدة لا يُعيد ترطيب المتجر (حارس الصدى)', async () => {
    const { database } = fakeDatabase()
    const satellite = new DesktopStateStorage(database, null)
    const notified: string[] = []
    const applier = (storeName: string) => { notified.push(storeName) }
    registerExternalSnapshotApplier(applier)
    await satellite.setItem('shopsys-data', '{"state":{"only":1}}')
    satellite.handleExternalChange('shopsys-data') // صدى بلا تغيير
    await satellite.drain('shopsys-data')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(notified).not.toContain('shopsys-data')
  })
})

describe('حذف عرض السعر أثناء حفظ نافذة أخرى', () => {
  const quotation = { id: 7, titleAr: 'عرض', projectId: null, status: 'won' }
  const snapshot = (quotations: object[]) => JSON.stringify({ state: { quotations } })
  it.each(['convert', 'edit'])('يرفض دمج الحذف مع %s لنفس العرض في الاتجاهين', operation => {
    const base = snapshot([quotation])
    const deleted = snapshot([{ ...quotation, deletedAt: '2026-11-06T12:00:00' }])
    const changed = snapshot([{ ...quotation, ...(operation === 'convert' ? { projectId: 9 } : { titleAr: 'معدل' }) }])
    expect(() => mergeConcurrentSnapshots(base, deleted, changed)).toThrow('تعارض')
    expect(() => mergeConcurrentSnapshots(base, changed, deleted)).toThrow('تعارض')
  })
  it('يسمح بالحذف مع تعديل عرض مختلف أو نافذة لم تغير العرض نفسه', () => {
    const other = { ...quotation, id: 8 }
    const base = snapshot([quotation, other])
    const deleted = snapshot([{ ...quotation, deletedAt: '2026-11-06T12:00:00' }, other])
    const changed = snapshot([quotation, { ...other, titleAr: 'عرض آخر معدل' }])
    const merged = JSON.parse(mergeConcurrentSnapshots(base, deleted, changed))
    expect(merged.state.quotations[0].deletedAt).toBeTruthy()
    expect(merged.state.quotations[1].titleAr).toBe('عرض آخر معدل')
    expect(JSON.parse(mergeConcurrentSnapshots(base, deleted, base)).state.quotations[0].deletedAt).toBeTruthy()
  })
})

describe('حماية حذف المشروع من مستند أُنشئ في نافذة أخرى', () => {
  it('يرفض دمج حذف المشروع مع مستخلص جديد في الاتجاهين', () => {
    const snapshot = (state: object) => JSON.stringify({ state })
    const base = snapshot({ projects: [{ id: 1, nameAr: 'مشروع' }], projectDeletionRecords: [], projectExtracts: [] })
    const deleted = snapshot({ projects: [], projectDeletionRecords: [{ id: 1 }], projectExtracts: [] })
    const created = snapshot({ projects: [{ id: 1, nameAr: 'مشروع' }], projectDeletionRecords: [], projectExtracts: [{ id: 1, projectId: 1 }] })
    expect(() => mergeConcurrentSnapshots(base, deleted, created)).toThrow(/المشروع المحذوف/)
    expect(() => mergeConcurrentSnapshots(base, created, deleted)).toThrow(/المشروع المحذوف/)
  })
})

it('رفض إحياء عرض حُذف فعلياً بتحديث متزامن أو لقطة قديمة', () => {
 const snapshot = (state: object) => JSON.stringify({ state })
 const base = snapshot({ quotations: [{ id: 7, titleAr: 'قديم' }], quotationDeletionRecords: [] })
 const deleted = snapshot({ quotations: [], quotationDeletionRecords: [{ id: 7, quoteNumber: 'QT-0007', at: 'today' }] })
 const edited = snapshot({ quotations: [{ id: 7, titleAr: 'معدل' }], quotationDeletionRecords: [] })
 expect(() => mergeConcurrentSnapshots(base, deleted, edited)).toThrow(/تعارض/)
 expect(() => mergeConcurrentSnapshots(base, edited, deleted)).toThrow(/تعارض/)
})

it('يحجب تعارض حذف حصر مع مستخلص أو مسودة تزامناً في الاتجاهين', () => {
 const snap = (state: object) => JSON.stringify({ state })
 const survey = { id: 1, projectId: 1 }
 const base = snap({ projectSurveys: [survey], surveyDeletionRecords: [], projectExtracts: [], projectExtractDrafts: [] })
 const deleted = snap({ projectSurveys: [], surveyDeletionRecords: [{ id: 1, projectId: 1 }], projectExtracts: [], projectExtractDrafts: [] })
 for (const key of ['projectExtracts', 'projectExtractDrafts']) {
  const changed = snap({ projectSurveys: [survey], surveyDeletionRecords: [], projectExtracts: [], projectExtractDrafts: [], [key]: [{ id: 11, projectId: 1 }] })
  expect(() => mergeConcurrentSnapshots(base, deleted, changed)).toThrow(/تعارض/)
  expect(() => mergeConcurrentSnapshots(base, changed, deleted)).toThrow(/تعارض/)
 }
})
it('لا يمنع سجل حذف قديم لمشروع قائم تسجيل مستخلص لاحق عند إعادة الحصر', () => {
 const snap = (state: object) => JSON.stringify({ state })
 const base = snap({ projectSurveys: [], surveyDeletionRecords: [{ id: 1, projectId: 1 }], projectExtracts: [], unrelated: 0 })
 const left = snap({ projectSurveys: [{ id: 2, projectId: 1 }], surveyDeletionRecords: [{ id: 1, projectId: 1 }], projectExtracts: [{ id: 3, projectId: 1 }], unrelated: 0 })
 const right = snap({ projectSurveys: [], surveyDeletionRecords: [{ id: 1, projectId: 1 }], projectExtracts: [], unrelated: 1 })
 expect(JSON.parse(mergeConcurrentSnapshots(base, left, right)).state.projectExtracts).toHaveLength(1)
})

it('يرفض لقطة غير قابلة للقراءة عند وجود دفتر معروف قبل إرسال الحفظ', () => {
  const previous = JSON.stringify({ state: { journal: [{ id: 1 }] } })
  expect(() => newJournalEntries('{invalid-json', previous)).toThrow(/تعذّر قراءة اللقطة الجديدة/)
})
