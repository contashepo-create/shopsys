/**
 * نموذج مختبري مستقل: تقسيم اللقطات إلى حقول وصفوف على قاعدة هدف فارغة.
 * ليس مصدراً للتطبيق ولا ترحيلاً إنتاجياً، ولا يستخرج المرفقات من JSON.
 * لا تُحذف اللقطات الأصلية، ولا يُعد هذا بديلاً عن جداول المجال والمعاملات.
 */
import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import { statSync } from 'node:fs'

const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const record = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x)
const encode = (x: unknown): string => JSON.stringify(x)
const put = (obj: Record<string, unknown>, key: string, value: unknown) => Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true })

type Snapshot = { store_name: string; revision: number; payload_json: string | null }
type Projected = { store_name: string; revision: number; is_deleted: number; wrapped: number; envelope_json: string | null; canonical_digest: string | null }
type Field = { field_name: string; field_kind: string; value_json: string | null; field_index: number }

/** لا يقبل سوى مصدر readonly وهدف فارغ منفصل؛ الكل يُكتب بمعاملة واحدة. */
export function buildShadowProjection(source: Database.Database, target: Database.Database): { stores: number; fields: number; rows: number } {
  if (source === target || !source.readonly || target.readonly) throw new Error('يلزم مصدر للقراءة فقط وهدف منفصل قابل للكتابة')
  const sourcePath = (source.pragma('database_list') as { name: string; file: string }[]).find(x => x.name === 'main')?.file
  const targetPath = (target.pragma('database_list') as { name: string; file: string }[]).find(x => x.name === 'main')?.file
  if (sourcePath && targetPath) {
    const a = statSync(sourcePath), b = statSync(targetPath)
    if (a.dev === b.dev && a.ino === b.ino) throw new Error('المصدر والهدف هما الملف نفسه')
  }
  if (target.prepare("SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get()) throw new Error('قاعدة الهدف ليست فارغة؛ لن تُستبدل بيانات')
  const sourceRead = source.transaction(() => {
    const snapshots = source.prepare('SELECT store_name, revision, payload_json FROM snapshots ORDER BY store_name').all() as Snapshot[]
    return target.transaction(() => {
      target.exec(`
        CREATE TABLE shadow_snapshots (store_name TEXT PRIMARY KEY, revision INTEGER NOT NULL, is_deleted INTEGER NOT NULL, wrapped INTEGER NOT NULL, envelope_json TEXT, canonical_digest TEXT);
        CREATE TABLE shadow_fields (store_name TEXT NOT NULL, field_index INTEGER NOT NULL, field_name TEXT NOT NULL, field_kind TEXT NOT NULL, value_json TEXT, PRIMARY KEY(store_name, field_index), UNIQUE(store_name, field_name));
        CREATE TABLE shadow_rows (store_name TEXT NOT NULL, field_index INTEGER NOT NULL, row_index INTEGER NOT NULL, value_json TEXT NOT NULL, PRIMARY KEY(store_name, field_index, row_index));
      `)
      const insertStore = target.prepare('INSERT INTO shadow_snapshots VALUES (?, ?, ?, ?, ?, ?)')
      const insertField = target.prepare('INSERT INTO shadow_fields VALUES (?, ?, ?, ?, ?)')
      const insertRow = target.prepare('INSERT INTO shadow_rows VALUES (?, ?, ?, ?)')
      let fields = 0, rows = 0
      for (const snapshot of snapshots) {
        if (snapshot.payload_json === null) { insertStore.run(snapshot.store_name, snapshot.revision, 1, 0, null, null); continue }
        let original: unknown
        try { original = JSON.parse(snapshot.payload_json) } catch { throw new Error('تعذّر تحليل لقطة المصدر؛ أُلغي الإسقاط') }
        if (!record(original)) throw new Error('لقطة المصدر ليست كائناً')
        const wrapped = Object.hasOwn(original, 'state')
        const state = wrapped ? original.state : original
        if (!record(state)) throw new Error('حالة المصدر ليست كائناً')
        const canonical = encode(original)
        // استبدال القيمة في مكانها يحفظ ترتيب الحقول الأخرى داخل الغلاف.
        const envelope = wrapped ? { ...original, state: null } : null
        insertStore.run(snapshot.store_name, snapshot.revision, 0, wrapped ? 1 : 0, envelope === null ? null : encode(envelope), digest(canonical))
        let index = 0
        for (const [name, value] of Object.entries(state)) {
          if (Array.isArray(value)) {
            insertField.run(snapshot.store_name, index, name, 'array', null)
            value.forEach((item, i) => { insertRow.run(snapshot.store_name, index, i, encode(item)); rows++ })
          } else insertField.run(snapshot.store_name, index, name, 'value', encode(value))
          index++; fields++
        }
      }
      verifyShadowProjection(source, target)
      return { stores: snapshots.length, fields, rows }
    })()
  })
  return sourceRead()
}

/** مقارنة كل اللقطات المعاد تركيبها، لا عدد الصفوف وحده. يرمي عند أي اختلاف. */
export function verifyShadowProjection(source: Database.Database, target: Database.Database): void {
  const originals = source.prepare('SELECT store_name, revision, payload_json FROM snapshots ORDER BY store_name').all() as Snapshot[]
  const projected = target.prepare('SELECT * FROM shadow_snapshots ORDER BY store_name').all() as Projected[]
  if (originals.length !== projected.length) throw new Error('عدد اللقطات غير متطابق')
  const readFields = target.prepare('SELECT field_index, field_name, field_kind, value_json FROM shadow_fields WHERE store_name = ? ORDER BY field_index')
  const readRows = target.prepare('SELECT row_index, value_json FROM shadow_rows WHERE store_name = ? AND field_index = ? ORDER BY row_index')
  for (let i = 0; i < originals.length; i++) {
    const a = originals[i], b = projected[i]
    if ((b.is_deleted !== 0 && b.is_deleted !== 1) || a.store_name !== b.store_name || a.revision !== b.revision || (a.payload_json === null) !== (b.is_deleted === 1)) throw new Error('مراجعة اللقطة أو حالتها غير متطابقة')
    if (a.payload_json === null) continue
    const state: Record<string, unknown> = Object.create(null)
    const fields = readFields.all(b.store_name) as Field[]
    for (let j = 0; j < fields.length; j++) {
      const field = fields[j]
      if (field.field_index !== j) throw new Error('ترتيب الحقول غير متصل')
      if (field.field_kind === 'array') {
        const rows = readRows.all(b.store_name, j) as { row_index: number; value_json: string }[]
        const values = rows.map((row, k) => { if (row.row_index !== k) throw new Error('ترتيب الصفوف غير متصل'); return JSON.parse(row.value_json) as unknown })
        put(state, field.field_name, values)
      } else if (field.field_kind === 'value' && field.value_json !== null) put(state, field.field_name, JSON.parse(field.value_json) as unknown)
      else throw new Error('نوع حقل غير مدعوم')
    }
    let reconstructed: unknown = state
    if (b.wrapped === 1 && b.envelope_json !== null) {
      const envelope: unknown = JSON.parse(b.envelope_json)
      if (!record(envelope) || !Object.hasOwn(envelope, 'state')) throw new Error('غلاف اللقطة غير صالح')
      put(envelope, 'state', state); reconstructed = envelope
    } else if (b.wrapped !== 0 || b.envelope_json !== null) throw new Error('غلاف اللقطة غير متسق')
    const expected = encode(JSON.parse(a.payload_json) as unknown)
    if (digest(expected) !== b.canonical_digest || encode(reconstructed) !== expected) throw new Error('محتوى الإسقاط غير متطابق مع الأصل')
  }
  // أي صف زائد أو يتيم يعني أن الجرد غير كامل، حتى إن طابقنا اللقطات المعروفة.
  const orphans = target.prepare(`SELECT (SELECT COUNT(*) FROM shadow_fields f LEFT JOIN shadow_snapshots s ON s.store_name=f.store_name WHERE s.store_name IS NULL OR s.is_deleted=1) + (SELECT COUNT(*) FROM shadow_rows r LEFT JOIN shadow_fields f ON f.store_name=r.store_name AND f.field_index=r.field_index WHERE f.store_name IS NULL OR f.field_kind!='array') AS n`).get() as { n: number }
  if (orphans.n) throw new Error('الإسقاط يحتوي صفوفاً غير مرتبطة')
}
