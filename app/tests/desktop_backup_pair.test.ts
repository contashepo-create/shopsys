import { afterEach, describe, expect, it, vi } from 'vitest'
import { readDesktopBackupPair } from '../src/data/persistentStorage.ts'
import { encryptLegacySnapshotForTest } from './legacy_snapshot_fixture.ts'

const row = (storeName: string, payloadJson: string | null) => ({ storeName, revision: 1, updatedAt: '2026-01-01', payloadJson })
function desktop(database: object) { vi.stubGlobal('shopsysDesktop', undefined); Object.defineProperty(window, 'shopsysDesktop', { configurable: true, value: { runtime: 'electron', database } }) }
afterEach(() => { delete (window as unknown as { shopsysDesktop?: unknown }).shopsysDesktop; vi.unstubAllGlobals() })

describe('قراءة SQLite المشتركة لتصدير النسخة', () => {
  it('تقرأ محتوى اللقطتين من استدعاء واحد دون كتابة', async () => {
    const getSnapshotPair = vi.fn(async () => [row('shopsys-app','{"state":{}}'), row('shopsys-data','{"state":{"items":[]}}')]), write = vi.fn()
    desktop({ getSnapshotPair, saveSnapshot: write })
    expect(await readDesktopBackupPair()).toEqual({ appRaw: '{"state":{}}', storeRaw: '{"state":{"items":[]}}' })
    expect(getSnapshotPair).toHaveBeenCalledOnce(); expect(write).not.toHaveBeenCalled()
  })
  it('تعود للتوافق القديم إذا لم يدعم الجسر القراءة المشتركة', async () => {
    desktop({}); expect(await readDesktopBackupPair()).toBeNull()
  })
  it('ترفض عكس ترتيب المخزنين أو رداً ناقصاً', async () => {
    desktop({ getSnapshotPair: async () => [row('shopsys-data','{}'), row('shopsys-app','{}')] })
    await expect(readDesktopBackupPair()).rejects.toThrow('غير صالحة')
  })
  it('تقرأ اللقطة القديمة بمفتاح التوافق دون إعادة كتابتها', async () => {
    const key = new Uint8Array(32).fill(5), plain = '{"state":{"items":[]}}', encrypted = await encryptLegacySnapshotForTest(plain, key)
    const write = vi.fn()
    desktop({ getSnapshotPair: async () => [row('shopsys-app',null), row('shopsys-data',encrypted)], getEncryptionKey: async () => key, saveSnapshot: write })
    expect(await readDesktopBackupPair()).toEqual({ appRaw: null, storeRaw: plain }); expect(write).not.toHaveBeenCalled()
  })
  it('لا تخفي غياب مفتاح اللقطة القديمة أو فشل اتصال SQLite', async () => {
    desktop({ getSnapshotPair: async () => [row('shopsys-app',null), row('shopsys-data','enc:v1:abc:def')], getEncryptionKey: async () => null })
    await expect(readDesktopBackupPair()).rejects.toThrow('مفتاح التوافق')
    desktop({ getSnapshotPair: async () => { throw new Error('read failed') } })
    await expect(readDesktopBackupPair()).rejects.toThrow('read failed')
  })
})
