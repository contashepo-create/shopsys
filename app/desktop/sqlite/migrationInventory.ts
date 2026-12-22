/**
 * جرد ما قبل الترحيل: قراءة فقط، ولا تُسجّل القيم أو أسماء الملفات أو المحتوى.
 * البصمات للمقارنة بين نسختين في البيئة نفسها؛ ليست دليلاً على صحة البيانات محاسبياً.
 */
import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'

export interface InventoryField {
  name: string
  kind: 'array' | 'object' | 'scalar' | 'null'
  count: number | null
  digest: string
}
export interface InventorySnapshot {
  storeName: string
  revision: number
  payloadBytes: number
  payloadDigest: string
  fields: InventoryField[]
  embeddedFiles: number
  embeddedCharacters: number
}
export interface MigrationInventory {
  snapshots: InventorySnapshot[]
}

const hash = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)

/** يرفض اللقطة غير القابلة للتحليل بدلاً من إنتاج جرد ناقص يبدو ناجحاً. */
export function inventoryDatabase(db: Database.Database): MigrationInventory {
  const rows = db.prepare('SELECT store_name, revision, payload_json FROM snapshots ORDER BY store_name').all() as { store_name: string; revision: number; payload_json: string | null }[]
  const snapshots: InventorySnapshot[] = []
  for (const row of rows) {
    if (row.payload_json === null) {
      // لقطة محذوفة منطقياً، نحفظ مراجعتها في الجرد دون اعتبارها حالة فارغة.
      snapshots.push({ storeName: row.store_name, revision: row.revision, payloadBytes: 0, payloadDigest: hash(''), fields: [], embeddedFiles: 0, embeddedCharacters: 0 })
      continue
    }
    let parsed: unknown
    try { parsed = JSON.parse(row.payload_json) } catch { throw new Error(`تعذّر تحليل لقطة المتجر ${row.store_name}؛ لم يُنشأ جرد ناقص`) }
    if (!isRecord(parsed)) throw new Error(`صيغة لقطة المتجر ${row.store_name} غير مدعومة`)
    const state = Object.hasOwn(parsed, 'state') ? parsed.state : parsed
    if (!isRecord(state)) throw new Error(`حالة المتجر ${row.store_name} ليست كائناً صالحاً للجرد`)
    const fields: InventoryField[] = Object.keys(state).sort().map(name => {
      const value = state[name]
      const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : isRecord(value) ? 'object' : 'scalar'
      return { name, kind, count: Array.isArray(value) ? value.length : null, digest: hash(JSON.stringify(value)) }
    })
    let embeddedFiles = 0
    let embeddedCharacters = 0
    // نشمل كل الحالات والإعدادات، لا مجموعتي مرفقات معروفتين فقط.
    const pending: unknown[] = [parsed]
    while (pending.length) {
      const value = pending.pop()
      if (typeof value === 'string' && /^data:[^,]*;base64,/i.test(value)) { embeddedFiles++; embeddedCharacters += value.length }
      else if (Array.isArray(value)) for (const item of value) pending.push(item)
      else if (isRecord(value)) for (const item of Object.values(value)) pending.push(item)
    }
    snapshots.push({ storeName: row.store_name, revision: row.revision, payloadBytes: Buffer.byteLength(row.payload_json), payloadDigest: hash(row.payload_json), fields, embeddedFiles, embeddedCharacters })
  }
  return { snapshots }
}
