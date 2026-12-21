/** إسقاط مرحلي لأسطر journal المحفوظة في SQLite؛ اللقطة والجدول الأصلي لا يتغيران. */
import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const obj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x)
const integer = (x: unknown): number | null => typeof x === 'number' && Number.isSafeInteger(x) ? x : null
const string = (x: unknown): string | null => typeof x === 'string' ? x : null

type Line = { line_index: number; account_code: string | null; debit_minor: number | null; credit_minor: number | null; note: string | null; cost_center_id: number | null; party_kind: string | null; party_id: number | null; related_branch_id: number | null; raw_json: string }
type Analysis = { status: 'complete' | 'invalid_json' | 'invalid_array' | 'invalid_line'; lines: Line[] }
function analyze(source: string): Analysis {
  let parsed: unknown
  try { parsed = JSON.parse(source) as unknown } catch { return { status: 'invalid_json', lines: [] } }
  if (!Array.isArray(parsed)) return { status: 'invalid_array', lines: [] }
  let invalid = false
  const lines: Line[] = parsed.map((line: unknown, index: number) => {
    const record = obj(line) ? line : {}, account = string(record.accountCode), debit = integer(record.debit), credit = integer(record.credit)
    const validOptional = (key: string, check: (value: unknown) => boolean) => record[key] == null || check(record[key])
    if (!obj(line) || account === null || debit === null || credit === null
      || !validOptional('note', value => typeof value === 'string')
      || !validOptional('partyKind', value => typeof value === 'string')
      || !['costCenterId', 'partyId', 'relatedBranchId'].every(key => validOptional(key, value => integer(value) !== null))) invalid = true
    return { line_index: index, account_code: account, debit_minor: debit, credit_minor: credit, note: string(record.note), cost_center_id: integer(record.costCenterId), party_kind: string(record.partyKind), party_id: integer(record.partyId), related_branch_id: integer(record.relatedBranchId), raw_json: JSON.stringify(line) }
  })
  return { status: invalid ? 'invalid_line' : 'complete', lines }
}

/** يجب أن تعمل داخل معاملة المالك، ولا تمحو أو تُصلح أسطراً تاريخية. */
export function projectJournalEntryLines(db: Database.Database, id: number, source: string): void {
  const projection = analyze(source)
  db.prepare('INSERT INTO journal_line_projection_state(journal_id, source_digest, status, line_count) VALUES (?, ?, ?, ?)').run(id, digest(source), projection.status, projection.lines.length)
  const put = db.prepare(`INSERT INTO journal_lines(journal_id, line_index, account_code, debit_minor, credit_minor, note, cost_center_id, party_kind, party_id, related_branch_id, raw_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  for (const r of projection.lines) put.run(id, r.line_index, r.account_code, r.debit_minor, r.credit_minor, r.note, r.cost_center_id, r.party_kind, r.party_id, r.related_branch_id, r.raw_json)
}

export function backfillJournalLines(db: Database.Database): void {
  // better-sqlite3 يمنع الكتابة أثناء iterator حي على الاتصال نفسه؛ صفحات
  // محدودة تُغلق القراءة قبل الكتابة ولا تحمّل اليومية كلها في الذاكرة.
  const first = db.prepare('SELECT id, lines_json FROM journal ORDER BY id LIMIT 100')
  const next = db.prepare('SELECT id, lines_json FROM journal WHERE id > ? ORDER BY id LIMIT 100')
  let last: number | null = null
  for (;;) {
    const rows = (last === null ? first.all() : next.all(last)) as { id: number; lines_json: string }[]
    if (!rows.length) break
    for (const row of rows) {
      projectJournalEntryLines(db, row.id, row.lines_json)
      assertJournalLineProjectionCurrent(db, row.id, row.lines_json)
    }
    last = rows[rows.length - 1].id
  }
}

/** يقارن الدليل وكل الأعمدة والترتيب؛ لا يثبت تطابق journal مع لقطة المتجر. */
export function assertJournalLineProjectionCurrent(db: Database.Database, id: number, source: string): void {
  const state = db.prepare('SELECT source_digest, status, line_count FROM journal_line_projection_state WHERE journal_id=?').get(id) as { source_digest: string; status: string; line_count: number } | undefined
  const expected = analyze(source)
  const actual = db.prepare('SELECT line_index, account_code, debit_minor, credit_minor, note, cost_center_id, party_kind, party_id, related_branch_id, raw_json FROM journal_lines WHERE journal_id=? ORDER BY line_index').all(id)
  if (!state || state.source_digest !== digest(source) || state.status !== expected.status || state.line_count !== expected.lines.length || JSON.stringify(actual) !== JSON.stringify(expected.lines)) throw new Error(`إسقاط أسطر القيد #${id} لا يطابق دليل SQLite — لم يُحفظ التغيير`)
}

/** فحص محافظ قبل الاستعادة؛ مخطط v2 دون الجدولين متوافق ولا يُعدّ إسقاطاً ناجحاً. */
export function verifyJournalLineProjections(db: Database.Database): void {
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
  const hasState = Boolean(table.get('journal_line_projection_state')), hasLines = Boolean(table.get('journal_lines'))
  const meta = table.get('meta') ? db.prepare("SELECT value FROM meta WHERE key='schema_version'").get() as { value: string } | undefined : undefined
  if (!hasState && !hasLines && !(meta && Number(meta.value) >= 3)) return
  if (!hasState || !hasLines) throw new Error('جداول إسقاط اليومية مفقودة — لم تُستعد القاعدة')
  const first = db.prepare('SELECT id, lines_json FROM journal ORDER BY id LIMIT 100')
  const next = db.prepare('SELECT id, lines_json FROM journal WHERE id > ? ORDER BY id LIMIT 100')
  let last: number | null = null, entries = 0
  for (;;) {
    const rows = (last === null ? first.all() : next.all(last)) as { id: number; lines_json: string }[]
    if (!rows.length) break
    for (const row of rows) { assertJournalLineProjectionCurrent(db, row.id, row.lines_json); entries++ }
    last = rows[rows.length - 1].id
  }
  const states = db.prepare('SELECT COUNT(*) n FROM journal_line_projection_state').get() as { n: number }
  const orphan = db.prepare('SELECT COUNT(*) n FROM journal_lines l LEFT JOIN journal j ON j.id=l.journal_id WHERE j.id IS NULL').get() as { n: number }
  if (states.n !== entries || orphan.n) throw new Error('سجلات إسقاط اليومية زائدة أو غير مرتبطة — لم تُستعد القاعدة')
}
