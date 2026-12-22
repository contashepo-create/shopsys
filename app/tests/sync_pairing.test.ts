import { describe, expect, it } from 'vitest'
import { exportSyncPairing, importSyncPairing, SYNC_PAIRING_PREFIX, SYNC_PAIRING_V2_PREFIX } from '../src/core/syncPairing.ts'
import { deriveKey, encryptText } from '../src/core/security.ts'

const config = {
  url: 'https://demo.supabase.co', anonKey: 'a'.repeat(40), storeId: 'shop-cairo-1',
  secret: 'S'.repeat(43), accessToken: 'A'.repeat(43),
}

describe('ملف ربط المزامنة المشفر', () => {
  it('ينقل الإعداد كاملاً دون ظهور الأسرار في الملف', async () => {
    const file = await exportSyncPairing(config, 'Strong-Pairing-2026', '2026-09-22T00:00:00Z')
    expect(file.startsWith(SYNC_PAIRING_V2_PREFIX)).toBe(true)
    expect(file).not.toContain(config.secret)
    expect(file).not.toContain(config.accessToken)
    expect(await importSyncPairing(file, 'Strong-Pairing-2026')).toEqual(config)
  })

  it('يرفض كلمة خاطئة وملفاً غير مشفر', async () => {
    const file = await exportSyncPairing(config, 'Strong-Pairing-2026')
    await expect(importSyncPairing(file, 'Wrong-Password-2026')).rejects.toThrow('خاطئة')
    await expect(importSyncPairing('plain json secrets', 'Strong-Pairing-2026')).rejects.toThrow('ليس ملف')
  })

  it('v2 (مراجعة 2026-12-15 — W-7): ملح عشوائي لكل ملف — تصديران بنفس كلمة المرور لا يتشابهان', async () => {
    const a = await exportSyncPairing(config, 'Strong-Pairing-2026')
    const b = await exportSyncPairing(config, 'Strong-Pairing-2026')
    const saltOf = (f: string) => f.slice(SYNC_PAIRING_V2_PREFIX.length).split('.')[0]
    expect(saltOf(a)).not.toBe(saltOf(b))
    expect(saltOf(a)).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(await importSyncPairing(a, 'Strong-Pairing-2026')).toEqual(config)
    expect(await importSyncPairing(b, 'Strong-Pairing-2026')).toEqual(config)
  })

  it('ملف v1 القديم (ملح تطبيق ثابت) ما زال يُقرأ للتوافق', async () => {
    const payload = { version: 1, exportedAt: '2026-09-22T00:00:00Z', ...config }
    const key = await deriveKey('sync-pairing:Strong-Pairing-2026')
    const legacy = SYNC_PAIRING_PREFIX + await encryptText(JSON.stringify(payload), key)
    expect(await importSyncPairing(legacy, 'Strong-Pairing-2026')).toEqual(config)
  })

  it('يرفض كلمة حماية قصيرة', async () => {
    await expect(exportSyncPairing(config, 'short')).rejects.toThrow('12')
  })
})
