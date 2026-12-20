/** مطابقة أدلة اليومية والتدقيق بين اللقطة والجداول القديمة، للقراءة فقط. */
import type Database from 'better-sqlite3'
type Row = Record<string, unknown>
const isRow = (x: unknown): x is Row => x !== null && typeof x === 'object' && !Array.isArray(x)
const normalized = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(normalized)
  if (isRow(v)) return Object.fromEntries(Object.keys(v).sort().map(k => [k, normalized(v[k])]))
  return v
}
const equal = (a: unknown, b: unknown): boolean => JSON.stringify(normalized(a)) === JSON.stringify(normalized(b))
const present = (x: unknown) => x === undefined ? null : x
const ledgerFields = [['entryNumber','entry_number'],['date','date'],['description','description'],['sourceType','source_type'],['sourceId','source_id'],['createdBy','created_by'],['createdAt','created_at'],['reversedByEntryId','reversed_by_entry_id'],['reversesEntryId','reverses_entry_id']] as const
const auditFields = [['at','at'],['user','user'],['kind','kind'],['title','title'],['refKey','ref_key']] as const
export interface ReconciliationGroup {
  snapshotRows: number; tableRows: number; duplicateIds: number; invalidIds: number; missingInTable: number; extraInTable: number; mismatchedRows: number; mismatchesByField: Record<string, number>
}
export interface LedgerReconciliation {
  journal: ReconciliationGroup & { invalidLinesJson: number; extraSnapshotFields: Record<string, number> }
  audit: ReconciliationGroup
}
function empty(snapshotRows: number, tableRows: number): ReconciliationGroup {
  return { snapshotRows, tableRows, duplicateIds: 0, invalidIds: 0, missingInTable: 0, extraInTable: 0, mismatchedRows: 0, mismatchesByField: {} }
}
function scanRows(rows: unknown[]): { map: Map<number, Row>; duplicateIds: number; invalidIds: number } {
  const map = new Map<number, Row>(); let duplicateIds = 0, invalidIds = 0
  for (const value of rows) {
    if (!isRow(value) || typeof value.id !== 'number' || !Number.isSafeInteger(value.id)) { invalidIds++; continue }
    if (map.has(value.id)) duplicateIds++
    else map.set(value.id, value)
  }
  return { map, duplicateIds, invalidIds }
}
function increment(counts: Record<string, number>, field: string): void { counts[field] = (counts[field] ?? 0) + 1 }

/** لا משנה רשומות ולא מניח שפריטי טבלה עודפים הם שגיאה: הם יכולים להיות היסטוריה מכוונת. */
export function reconcileLedgerEvidence(db: Database.Database): LedgerReconciliation {
  if (!db.readonly) throw new Error('يجب فتح قاعدة البيانات للقراءة فقط')
  return db.transaction(() => {
    const snapshot = db.prepare("SELECT payload_json FROM snapshots WHERE store_name='shopsys-data'").get() as { payload_json: string | null } | undefined
    if (!snapshot?.payload_json) throw new Error('لا توجد لقطة بيانات للفحص')
    let parsed: unknown
    try { parsed = JSON.parse(snapshot.payload_json) } catch { throw new Error('لقطة البيانات غير قابلة للقراءة') }
    if (!isRow(parsed)) throw new Error('لقطة البيانات غير صالحة')
    const state = Object.hasOwn(parsed, 'state') ? parsed.state : parsed
    if (!isRow(state) || !Array.isArray(state.journal) || !Array.isArray(state.auditLog)) throw new Error('اليومية أو سجل التدقيق غير متاح في اللقطة')
    const journalTable = db.prepare('SELECT * FROM journal').all() as Row[]
    const auditTable = db.prepare('SELECT * FROM audit_log').all() as Row[]
    const j = scanRows(state.journal), a = scanRows(state.auditLog)
    const jt = new Map(journalTable.map(row => [row.id as number, row])), at = new Map(auditTable.map(row => [row.id as number, row]))
    const journal: LedgerReconciliation['journal'] = { ...empty(state.journal.length, journalTable.length), duplicateIds: j.duplicateIds, invalidIds: j.invalidIds, invalidLinesJson: 0, extraSnapshotFields: Object.create(null) as Record<string, number> }
    const audit: ReconciliationGroup = { ...empty(state.auditLog.length, auditTable.length), duplicateIds: a.duplicateIds, invalidIds: a.invalidIds }
    const represented = new Set(['id', 'lines', ...ledgerFields.map(([name]) => name)])
    for (const row of j.map.values()) {
      for (const field of Object.keys(row)) if (!represented.has(field)) increment(journal.extraSnapshotFields, field)
      const other = jt.get(row.id as number)
      if (!other) { journal.missingInTable++; continue }
      let mismatch = false
      for (const [name, sql] of ledgerFields) if (!equal(present(row[name]), present(other[sql]))) { mismatch = true; increment(journal.mismatchesByField, name) }
      let lines: unknown
      try { lines = typeof other.lines_json === 'string' ? JSON.parse(other.lines_json) : undefined } catch { journal.invalidLinesJson++; lines = undefined }
      if (!equal(row.lines, lines)) { mismatch = true; increment(journal.mismatchesByField, 'lines') }
      if (mismatch) journal.mismatchedRows++
    }
    for (const id of jt.keys()) if (!j.map.has(id)) journal.extraInTable++
    for (const row of a.map.values()) {
      const other = at.get(row.id as number)
      if (!other) { audit.missingInTable++; continue }
      let mismatch = false
      for (const [name, sql] of auditFields) if (!equal(present(row[name]), present(other[sql]))) { mismatch = true; increment(audit.mismatchesByField, name) }
      if (mismatch) audit.mismatchedRows++
    }
    for (const id of at.keys()) if (!a.map.has(id)) audit.extraInTable++
    return { journal, audit }
  })()
}
