/** فحص للقراءة فقط: مرايا c_* الحالية ليست مصدر الحقيقة ولا تُصلَح تلقائياً هنا. */
import type Database from 'better-sqlite3'

export interface MirrorFinding {
  collection: string
  snapshotRows: number
  mirrorRows: number
  missingTable: boolean
  duplicateSourceKeys: number
  duplicateMirrorKeys: number
  missingRows: number
  extraRows: number
  changedRows: number
  orderMismatch: boolean
  invalidMirrorJson: number
}
export interface MirrorReport { collections: MirrorFinding[]; unsupportedFieldNames: string[] }
const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const key = (id: number | null, position: number) => id === null ? `pos:${position}` : `id:${id}`

type MirrorRow = { payload_id: number | null; payload_json: string; seq: number }

/** لا يعرض محتوى السجلات؛ النتائج تقرير تعارضات وليست رخصة لإصلاح آلي. */
export function reconcileMirrors(db: Database.Database, storeName = 'shopsys-data'): MirrorReport {
  if (!db.readonly) throw new Error('يجب فتح القاعدة للقراءة فقط قبل المقارنة')
  return db.transaction(() => {
    const snapshot = db.prepare('SELECT payload_json FROM snapshots WHERE store_name = ?').get(storeName) as { payload_json: string | null } | undefined
    if (!snapshot || snapshot.payload_json === null) throw new Error('لقطة البيانات مفقودة أو محذوفة')
    let data: unknown
    try { data = JSON.parse(snapshot.payload_json) } catch { throw new Error('لقطة البيانات غير قابلة للتحليل') }
    if (!isRecord(data)) throw new Error('لقطة البيانات ليست كائناً')
    const state = Object.hasOwn(data, 'state') ? data.state : data
    if (!isRecord(state)) throw new Error('حالة لقطة البيانات غير صالحة')
    const report: MirrorReport = { collections: [], unsupportedFieldNames: [] }
    for (const [name, entries] of Object.entries(state)) {
      if (!Array.isArray(entries)) continue
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) { report.unsupportedFieldNames.push(name); continue }
      const table = `c_${name}`
      const exists = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))
      const mirror = exists ? db.prepare(`SELECT payload_id, payload_json, seq FROM "${table}" WHERE deleted_at IS NULL ORDER BY seq, snowflake_id`).all() as MirrorRow[] : []
      const finding: MirrorFinding = { collection: name, snapshotRows: entries.length, mirrorRows: mirror.length, missingTable: !exists, duplicateSourceKeys: 0, duplicateMirrorKeys: 0, missingRows: 0, extraRows: 0, changedRows: 0, orderMismatch: false, invalidMirrorJson: 0 }
      const sourceMap = new Map<string, string>(), mirrorMap = new Map<string, string>()
      const sourceKeys: string[] = [], mirrorKeys: string[] = []
      entries.forEach((entry, position) => {
        const id = isRecord(entry) && typeof entry.id === 'number' ? entry.id : null
        const k = key(id, position); sourceKeys.push(k)
        if (sourceMap.has(k)) finding.duplicateSourceKeys++
        sourceMap.set(k, JSON.stringify(entry))
      })
      for (const row of mirror) {
        const k = key(row.payload_id, row.seq); mirrorKeys.push(k)
        if (mirrorMap.has(k)) finding.duplicateMirrorKeys++
        try { mirrorMap.set(k, JSON.stringify(JSON.parse(row.payload_json) as unknown)) }
        catch { finding.invalidMirrorJson++; mirrorMap.set(k, '') }
      }
      for (const [k, value] of sourceMap) {
        if (!mirrorMap.has(k)) finding.missingRows++
        else if (mirrorMap.get(k) !== value) finding.changedRows++
      }
      for (const k of mirrorMap.keys()) if (!sourceMap.has(k)) finding.extraRows++
      finding.orderMismatch = sourceKeys.length !== mirrorKeys.length || sourceKeys.some((k, i) => k !== mirrorKeys[i])
      report.collections.push(finding)
    }
    return report
  })()
}
