/**
 * مراجعة الويب والمزامنة 2026-12-15 — عزل الجلسة في المزامنة السحابية:
 *  W-3: تغيّر مفاتيح الجلسة وحدها (دخول/خروج/قفل محاولات) لا يرفع علم dirty
 *       (كان يدفع الحالة كاملة كل دقيقة ويرفع rev بلا تغيير).
 *  W-4: `loginGuard` مفتاح محلي لا يُزامَن — كان يُدفع للسحابة فيُمسح قفل محاولات
 *       الرقم السري على جهاز بسحب حالة من جهاز آخر.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore, DEFAULT_SYNC_SETTINGS } from '../src/stores/app.store.ts'
import { useRawDataStore } from '../src/data/repo.ts'

const { syncOnceMock } = vi.hoisted(() => ({ syncOnceMock: vi.fn() }))

vi.mock('../src/data/syncClient.ts', () => ({ syncOnce: syncOnceMock, validateSyncConfig: () => [] }))
vi.mock('../src/data/secureStorage.ts', () => ({
  encryptForDevice: vi.fn(async (plain: string) => `encrypted:${plain}`),
  decryptForDevice: vi.fn(async (stored: string) => stored.replace(/^encrypted:/, '')),
}))

import { runSyncCycle, watchLocalChanges } from '../src/data/syncRunner.ts'

const SYNC_CONFIG = {
  enabled: true, url: 'https://demo.supabase.co', anonKey: 'a'.repeat(40), storeId: 'test-store',
  secret: 's'.repeat(43), accessToken: 't'.repeat(43), lastKnownRev: 1, lastSyncedAt: null, lastResult: null, dirty: false,
}

beforeEach(() => {
  syncOnceMock.mockReset().mockResolvedValue({ action: 'noop', newRev: 1, message: 'لا تغييرات' })
  useRawDataStore.setState({ journal: [], customers: [], projectDeletionRecords: [], projects: [], retentionReleases: [], projectExtracts: [], clientAdvances: [], paymentTerminalTransactions: [], loginGuard: { failures: 0, lockedUntil: null }, currentUserId: null, loggedOut: false } as never)
  useAppStore.setState((state) => ({ ...state, sync: { ...DEFAULT_SYNC_SETTINGS, ...SYNC_CONFIG } }))
})

describe('عزل الجلسة في المزامنة', () => {
  it('W-3: تغيير الدخول/الخروج/قفل المحاولات وحده لا يرفع dirty؛ تغيير البيانات يرفعه', () => {
    watchLocalChanges()
    expect(useAppStore.getState().sync.dirty).toBe(false)
    useRawDataStore.setState({ currentUserId: 7 } as never)
    useRawDataStore.setState({ loggedOut: true } as never)
    useRawDataStore.setState({ loginGuard: { failures: 3, lockedUntil: null } } as never)
    expect(useAppStore.getState().sync.dirty).toBe(false)
    useRawDataStore.setState({ customers: [{ id: 1, nameAr: 'عميل' }] as never })
    expect(useAppStore.getState().sync.dirty).toBe(true)
  })

  it('W-4: loginGuard لا يغادر الجهاز في الحالة المدفوعة', async () => {
    useAppStore.setState((state) => ({ ...state, sync: { ...state.sync, dirty: true } }))
    await runSyncCycle()
    const localData = syncOnceMock.mock.calls.at(-1)![0].localData as string
    const pushed = JSON.parse(localData) as Record<string, unknown>
    expect(pushed.loginGuard).toBeUndefined()
    expect(pushed.currentUserId).toBeUndefined()
    expect(pushed.loggedOut).toBeUndefined()
    expect(pushed.customers).toEqual([])
  })

  it('W-4: حالة سحابية تحمل loginGuard لا تمسح قفل المحاولات المحلي', async () => {
    useRawDataStore.setState({ loginGuard: { failures: 4, lockedUntil: '2026-12-15T10:00:00Z' } } as never)
    syncOnceMock.mockResolvedValue({
      action: 'pulled', newRev: 5,
      pulledData: JSON.stringify({ journal: [], treasuries: [], customers: [{ id: 9, nameAr: 'من السحابة' }], loginGuard: { failures: 0, lockedUntil: null }, currentUserId: 99 }),
      message: 'سُحبت',
    })
    const r = await runSyncCycle()
    expect(r.ok).toBe(true)
    expect(useRawDataStore.getState().loginGuard).toEqual({ failures: 4, lockedUntil: '2026-12-15T10:00:00Z' })
    expect(useRawDataStore.getState().currentUserId).toBeNull()
    expect(useRawDataStore.getState().customers).toEqual([{ id: 9, nameAr: 'من السحابة' }])
  })
})

/* ─── W-2: شريحة sync بعد استعادة نسخة احتياطية ─── */
import { syncSliceAfterRestore } from '../src/core/sync.ts'

describe('استعادة نسخة احتياطية على جهاز مُزامَد', () => {
  it('جهاز مُعدّ: يُحتفظ باتصاله الحالي وآخر مراجعة يعرفها، وتُعلَّم الحالة المستعادة dirty', () => {
    const live = { enabled: true, url: 'https://demo.supabase.co', anonKey: 'a', storeId: 's', secret: 'k', accessToken: 't', lastKnownRev: 55, lastSyncedAt: null, lastResult: 'x', dirty: false }
    const backupSync = { ...live, secret: 'OLD', lastKnownRev: 40, dirty: false }
    const fixed = syncSliceAfterRestore(live, backupSync)
    expect(fixed).toMatchObject({ enabled: true, secret: 'k', lastKnownRev: 55, dirty: true, lastResult: null })
  })

  it('جهاز غير مُعدّ (جهاز جديد يُقلَّم عبر نسخة): لا تغيير — تأخذ إعداداته من النسخة', () => {
    expect(syncSliceAfterRestore({ enabled: false, url: '' }, { enabled: true, url: 'https://x', lastKnownRev: 3 })).toBeUndefined()
    expect(syncSliceAfterRestore(undefined, undefined)).toBeUndefined()
  })
})
