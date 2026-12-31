import { decryptSnapshot } from './snapshotKeyProbe.ts'

/** Fail closed when the persisted network-client state cannot be established. */
export function assertLanClientStopped(raw: string | null, key: Buffer): void {
  if (!raw) throw new Error('لقطة الإعدادات غير متاحة')
  const plain = raw.startsWith('enc:') ? decryptSnapshot(raw, key) : raw
  let parsed: unknown
  try { parsed = JSON.parse(plain) as unknown } catch { throw new Error('لقطة الإعدادات غير صالحة') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('لقطة الإعدادات غير صالحة')
  const root = parsed as Record<string, unknown>, state = Object.hasOwn(root, 'state') ? root.state : root
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('حالة الإعدادات غير صالحة')
  const client = (state as Record<string, unknown>).lanClient
  if (client === undefined || client === null) return
  if (typeof client !== 'object' || Array.isArray(client)) throw new Error('إعداد عميل الشبكة غير صالح')
  const enabled = (client as Record<string, unknown>).enabled
  if (enabled !== undefined && typeof enabled !== 'boolean') throw new Error('إعداد عميل الشبكة غير صالح')
  if (enabled === true) throw new Error('أوقف وضع عميل الشبكة وأعد تشغيل البرنامج قبل صيانة القاعدة')
}
