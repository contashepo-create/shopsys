/** مطابقة محافظة لأدلة SQL واللقطة بعد كتابة تجريبية، داخل المعاملة وقبل اعتمادها. */
import type Database from 'better-sqlite3'
import { verifyJournalLineProjections } from './journalLinesProjection.ts'

type Row = Record<string, unknown>
const journalFields = 'id, entry_number, date, description, source_type, source_id, lines_json, created_by, created_at, reversed_by_entry_id, reverses_entry_id'
const auditFields = 'id, at, user, kind, title, ref_key'
export type RestoreEvidenceBefore = { journal: Row[]; audit: Row[] }

export function readRestoreEvidence(db: Database.Database): RestoreEvidenceBefore {
  return {
    journal: db.prepare(`SELECT ${journalFields} FROM journal ORDER BY id`).all() as Row[],
    audit: db.prepare(`SELECT ${auditFields} FROM audit_log ORDER BY id`).all() as Row[],
  }
}
function records(value: unknown, label: string): Row[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error(`أدلة ${label} غير صالحة`)
  const ids = new Set<number>()
  return value.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`سجل ${label} غير صالح`)
    const record = value as Row, id = record.id
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || ids.has(id)) throw new Error(`معرّف ${label} غير صالح أو مكرر`)
    ids.add(id)
    return record
  })
}
function linesMatch(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  const fields = ['accountCode', 'debit', 'credit', 'note', 'costCenterId', 'partyKind', 'partyId', 'relatedBranchId']
  return a.every((line: unknown, i) => {
    const other: unknown = b[i]
    if (!line || typeof line !== 'object' || Array.isArray(line) || !other || typeof other !== 'object' || Array.isArray(other)) return false
    return fields.every(field => ((line as Row)[field] ?? null) === ((other as Row)[field] ?? null))
  })
}
/** يرفض أيضاً نقص الأدلة القديمة بدلاً من اختلاقها أو إعادة كتابتها. */
export function assertRestoreEvidence(db: Database.Database, data: Row, before: RestoreEvidenceBefore): void {
  const after = readRestoreEvidence(db), journal = records(data.journal, 'اليومية'), audit = records(data.auditLog, 'التدقيق')
  const journalById = new Map(journal.map(row => [row.id, row])), auditById = new Map(audit.map(row => [row.id, row]))
  if (journal.length !== after.journal.length || audit.length !== after.audit.length) throw new Error('أدلة SQLite لا تطابق عدد سجلات اللقطة — راجع البيانات')
  for (const row of after.journal) {
    const item = journalById.get(row.id)
    if (!item) throw new Error('قيد SQLite غير موجود في اللقطة')
    let lines: unknown
    try { lines = JSON.parse(String(row.lines_json)) as unknown } catch { throw new Error('أسطر قيد SQLite غير صالحة') }
    if (row.entry_number !== (item.entryNumber ?? item.id) || row.date !== item.date || row.description !== item.description || row.source_type !== item.sourceType || row.source_id !== (item.sourceId ?? null) || row.created_by !== item.createdBy || row.created_at !== item.createdAt || row.reversed_by_entry_id !== (item.reversedByEntryId ?? null) || row.reverses_entry_id !== (item.reversesEntryId ?? null) || !linesMatch(lines, item.lines)) throw new Error(`قيد SQLite #${String(row.id)} لا يطابق اللقطة`)
  }
  for (const row of after.audit) {
    const item = auditById.get(row.id)
    if (!item || row.at !== item.at || row.user !== item.user || row.kind !== item.kind || row.title !== item.title || row.ref_key !== (item.refKey ?? null)) throw new Error(`حدث التدقيق #${String(row.id)} لا يطابق اللقطة`)
  }
  const nextJournal = new Map(after.journal.map(row => [row.id, row])), nextAudit = new Map(after.audit.map(row => [row.id, row]))
  for (const row of before.journal) {
    const next = nextJournal.get(row.id)
    if (!next || Object.keys(row).some(field => field !== 'reversed_by_entry_id' && row[field] !== next[field]) || (row.reversed_by_entry_id != null && row.reversed_by_entry_id !== next.reversed_by_entry_id)) throw new Error(`تغيّر دليل القيد #${String(row.id)} في SQLite`)
  }
  for (const row of before.audit) {
    const next = nextAudit.get(row.id)
    if (!next || Object.keys(row).some(field => row[field] !== next[field])) throw new Error(`تغيّر دليل التدقيق #${String(row.id)} في SQLite`)
  }
  verifyJournalLineProjections(db)
}
