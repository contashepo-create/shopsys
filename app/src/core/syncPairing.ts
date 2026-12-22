import { decryptText, deriveKey, encryptText, isEncrypted } from './security.ts'

export const SYNC_PAIRING_PREFIX = 'TAHAKAM-SYNC1.'
export const PAIRING_PASSWORD_MIN = 12
export const SYNC_SECRET_RE = /^[A-Za-z0-9_-]{43}$/

export interface SyncPairingConfig {
  url: string
  anonKey: string
  storeId: string
  secret: string
  accessToken: string
}

interface PairingPayload extends SyncPairingConfig {
  /** 1 = ملح تطبيق ثابت (قديم) · 2 = ملح عشوائي لكل ملف (W-7) */
  version: 1 | 2
  exportedAt: string
}

function assertPassword(password: string): void {
  if (password.length < PAIRING_PASSWORD_MIN) throw new Error(`كلمة حماية ملف الربط يجب ألا تقل عن ${PAIRING_PASSWORD_MIN} خانة`)
}

export function validatePairingConfig(c: SyncPairingConfig): void {
  if (!/^https:\/\//.test(c.url)) throw new Error('ملف الربط: رابط Supabase غير صالح')
  if (c.anonKey.length < 20) throw new Error('ملف الربط: مفتاح anon غير صالح')
  if (!c.storeId.trim()) throw new Error('ملف الربط: معرف المتجر مفقود')
  if (!SYNC_SECRET_RE.test(c.secret)) throw new Error('ملف الربط: سر التشفير يجب أن يكون مفتاحاً مولداً 256-bit')
  if (!SYNC_SECRET_RE.test(c.accessToken)) throw new Error('ملف الربط: اعتماد العزل غير صالح')
}

/** حزمة ربط مشفرة لنقل إعداد المزامنة إلى جهاز آخر دون ملف أسرار صريح. */
/**
 * الصيغة v2 (مراجعة الويب والمزامنة 2026-12-15 — W-7): ملح عشوائي 16 بايت لكل ملف.
 * كانت v1 تشتق المفتاح من كلمة المرور بملح تطبيق ثابت — فملفات الربط كلها تشترك في الملح
 * نفسه، وتُكسر كلمات المرور الضعيفة بجداول مشتركة بين كل عملاء التطبيق. الملف ينتقل
 * عادةً عبر واتساب ويحمل كل مفاتيح فك بيانات السحابة، فكلمة المرور هي حمايته الوحيدة.
 * الصيغة: TAHAKAM-SYNC2.<ملح base64url>.<شفرة SSENC1>
 */
export const SYNC_PAIRING_V2_PREFIX = 'TAHAKAM-SYNC2.'

function randomSaltB64Url(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export async function exportSyncPairing(config: SyncPairingConfig, password: string, now = new Date().toISOString()): Promise<string> {
  assertPassword(password)
  validatePairingConfig(config)
  const payload: PairingPayload = { version: 2, exportedAt: now, ...config }
  const salt = randomSaltB64Url()
  const key = await deriveKey(`sync-pairing:${salt}:${password}`)
  return SYNC_PAIRING_V2_PREFIX + salt + '.' + await encryptText(JSON.stringify(payload), key)
}

export async function importSyncPairing(fileText: string, password: string): Promise<SyncPairingConfig> {
  assertPassword(password)
  const trimmed = fileText.trim()
  const isV2 = trimmed.startsWith(SYNC_PAIRING_V2_PREFIX)
  if (!isV2 && !trimmed.startsWith(SYNC_PAIRING_PREFIX)) throw new Error('هذا ليس ملف ربط تَحَكَّم')
  let salt = ''
  let encrypted = trimmed.slice(isV2 ? SYNC_PAIRING_V2_PREFIX.length : SYNC_PAIRING_PREFIX.length)
  if (isV2) {
    const dot = encrypted.indexOf('.')
    if (dot <= 0) throw new Error('ملف الربط تالف')
    salt = encrypted.slice(0, dot)
    encrypted = encrypted.slice(dot + 1)
  }
  if (!isEncrypted(encrypted)) throw new Error('ملف الربط غير مشفر أو تالف')
  try {
    // v1 (ملح تطبيق ثابت) تُقرأ للتوافق؛ التصدير يولّد v2 فقط
    const key = await deriveKey(salt ? `sync-pairing:${salt}:${password}` : `sync-pairing:${password}`)
    const parsed = JSON.parse(await decryptText(encrypted, key)) as Partial<PairingPayload>
    if (parsed.version !== 1 && parsed.version !== 2) throw new Error('إصدار ملف الربط غير مدعوم')
    const config: SyncPairingConfig = {
      url: String(parsed.url ?? ''), anonKey: String(parsed.anonKey ?? ''), storeId: String(parsed.storeId ?? ''),
      secret: String(parsed.secret ?? ''), accessToken: String(parsed.accessToken ?? ''),
    }
    validatePairingConfig(config)
    return config
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('ملف الربط:')) throw error
    throw new Error('تعذر فتح ملف الربط — كلمة الحماية خاطئة أو الملف تالف')
  }
}
