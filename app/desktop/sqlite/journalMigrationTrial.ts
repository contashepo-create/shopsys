/** ترحيل تجريبي مستقل لدفتر اليومية؛ لا يبدّل مصدر التطبيق ولا يصلح للاستعادة. */
import { statSync } from 'node:fs'
import type Database from 'better-sqlite3'

type Row = Record<string, unknown>
const isRow = (v: unknown): v is Row => v !== null && typeof v === 'object' && !Array.isArray(v)
const integer = (v: unknown, field: string): number => {
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Error(`قيمة عددية غير صالحة في ${field}؛ أُلغي الترحيل التجريبي`)
  return v
}
const text = (v: unknown, field: string): string => {
  if (typeof v !== 'string') throw new Error(`قيمة نصية غير صالحة في ${field}؛ أُلغي الترحيل التجريبي`)
  return v
}
function journalFrom(source: Database.Database): Row[] {
  const row = source.prepare("SELECT payload_json FROM snapshots WHERE store_name='shopsys-data'").get() as { payload_json: string | null } | undefined
  if (!row?.payload_json) throw new Error('لقطة البيانات مفقودة')
  let parsed: unknown
  try { parsed = JSON.parse(row.payload_json) } catch { throw new Error('لقطة البيانات غير قابلة للتحليل') }
  if (!isRow(parsed)) throw new Error('لقطة البيانات غير صالحة')
  const state = Object.hasOwn(parsed, 'state') ? parsed.state : parsed
  if (!isRow(state) || !Array.isArray(state.journal) || !state.journal.every(isRow)) throw new Error('اليومية ليست قائمة صالحة')
  return state.journal
}
function ensureSeparate(source: Database.Database, target: Database.Database): void {
  if (source === target || !source.readonly || target.readonly) throw new Error('يلزم مصدر للقراءة فقط وهدف منفصل قابل للكتابة')
  const path = (db: Database.Database) => (db.pragma('database_list') as { name: string; file: string }[]).find(r => r.name === 'main')?.file
  const a = path(source), b = path(target)
  if (a && b) { const sa = statSync(a), sb = statSync(b); if (sa.dev === sb.dev && sa.ino === sb.ino) throw new Error('المصدر والهدف هما الملف نفسه') }
}

export interface JournalTrialSummary { entries: number; lines: number; unbalancedEntries: number; duplicateIds: number }
/** يحفظ المدين والدائن بالأعداد الصحيحة دون تقريب؛ لا يغيّر أي قيد تاريخي غير متوازن. */
export function buildJournalTrial(source: Database.Database, target: Database.Database): JournalTrialSummary {
  ensureSeparate(source, target)
  if (target.prepare("SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1").get()) throw new Error('قاعدة الهدف ليست فارغة')
  target.pragma('foreign_keys = ON')
  return source.transaction(() => {
    const journal = journalFrom(source)
    return target.transaction(() => {
      target.exec(`CREATE TABLE trial_journal_entries (position INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL, branch_id INTEGER, entry_number INTEGER NOT NULL, entry_date TEXT NOT NULL, source_type TEXT NOT NULL, payload_json TEXT NOT NULL);
        CREATE INDEX trial_journal_entry_id ON trial_journal_entries(entry_id);
        CREATE INDEX trial_journal_branch_date ON trial_journal_entries(branch_id, entry_date);
        CREATE TABLE trial_journal_lines (entry_position INTEGER NOT NULL REFERENCES trial_journal_entries(position), position INTEGER NOT NULL, account_code TEXT NOT NULL, debit_minor INTEGER NOT NULL, credit_minor INTEGER NOT NULL, payload_json TEXT NOT NULL, PRIMARY KEY(entry_position,position));`)
      const putEntry = target.prepare('INSERT INTO trial_journal_entries VALUES (?, ?, ?, ?, ?, ?, ?)')
      const putLine = target.prepare('INSERT INTO trial_journal_lines VALUES (?, ?, ?, ?, ?, ?)')
      let lines = 0, unbalancedEntries = 0, duplicateIds = 0
      const ids = new Set<number>()
      journal.forEach((entry, i) => {
        const id = integer(entry.id, 'journal.id'), number = integer(entry.entryNumber, 'journal.entryNumber')
        const branch = entry.branchId == null ? null : integer(entry.branchId, 'journal.branchId')
        if (ids.has(id)) duplicateIds++; ids.add(id)
        if (!Array.isArray(entry.lines) || !entry.lines.every(isRow)) throw new Error('أسطر قيد غير صالحة')
        putEntry.run(i, id, branch, number, text(entry.date, 'journal.date'), text(entry.sourceType, 'journal.sourceType'), JSON.stringify(entry))
        let debit = 0n, credit = 0n
        entry.lines.forEach((line: Row, j: number) => {
          const d = integer(line.debit, 'line.debit'), c = integer(line.credit, 'line.credit')
          debit += BigInt(d); credit += BigInt(c)
          putLine.run(i, j, text(line.accountCode, 'line.accountCode'), d, c, JSON.stringify(line)); lines++
        })
        if (debit !== credit) unbalancedEntries++
      })
      verifyJournalTrial(source, target)
      return { entries: journal.length, lines, unbalancedEntries, duplicateIds }
    })()
  })()
}

/** يقارن كل حقل إسقاط، الحمولة الأصلية، جميع الأسطر وأرقامها؛ دون إصلاح. */
export function verifyJournalTrial(source: Database.Database, target: Database.Database): void {
  const entries = journalFrom(source)
  const rows = target.prepare('SELECT * FROM trial_journal_entries ORDER BY position').all() as { position: number; entry_id: number; branch_id: number | null; entry_number: number; entry_date: string; source_type: string; payload_json: string }[]
  if (rows.length !== entries.length) throw new Error('عدد قيود اليومية غير متطابق')
  const getLines = target.prepare('SELECT * FROM trial_journal_lines WHERE entry_position = ? ORDER BY position')
  let count = 0
  entries.forEach((entry, i) => {
    const row = rows[i]
    if (row.position !== i || row.entry_id !== entry.id || row.branch_id !== (entry.branchId ?? null) || row.entry_number !== entry.entryNumber || row.entry_date !== entry.date || row.source_type !== entry.sourceType || row.payload_json !== JSON.stringify(entry)) throw new Error('قيد اليومية غير متطابق')
    if (!Array.isArray(entry.lines)) throw new Error('أسطر القيد غير صالحة')
    const actual = getLines.all(i) as { position: number; account_code: string; debit_minor: number; credit_minor: number; payload_json: string }[]
    if (actual.length !== entry.lines.length) throw new Error('عدد أسطر القيد غير متطابق')
    entry.lines.forEach((line: unknown, j: number) => {
      const r = actual[j]
      if (!isRow(line) || r.position !== j || r.account_code !== line.accountCode || r.debit_minor !== line.debit || r.credit_minor !== line.credit || r.payload_json !== JSON.stringify(line)) throw new Error('سطر القيد غير متطابق')
      count++
    })
  })
  const total = target.prepare('SELECT COUNT(*) n FROM trial_journal_lines').get() as { n: number }
  if (total.n !== count || (target.pragma('foreign_key_check') as unknown[]).length) throw new Error('أسطر يتيمة في الهدف')
}
