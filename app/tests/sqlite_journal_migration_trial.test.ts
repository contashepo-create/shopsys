import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildJournalTrial, verifyJournalTrial } from '../desktop/sqlite/journalMigrationTrial.ts'

function fixture(entries: unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), 'journal-trial-')), path = join(dir, 'source.db')
  const db = new Database(path)
  db.exec('CREATE TABLE snapshots (store_name TEXT PRIMARY KEY, payload_json TEXT)')
  db.prepare('INSERT INTO snapshots VALUES (?, ?)').run('shopsys-data', JSON.stringify({ state: { journal: entries } }))
  db.close()
  return { dir, path }
}
const entry = { id: 5, branchId: 2, entryNumber: 4, date: '2026-01-01', sourceType: 'sale', lines: [{ accountCode: '1101', debit: 100, credit: 0, note: 'x' }, { accountCode: '4101', debit: 0, credit: 100 }], extraEvidence: { unknown: true } }

describe('ترحيل تجريبي لقيود اليومية', () => {
  it('ينقل أعمدة القيود والأسطر ويكشف التعديل بعد إعادة فتح الهدف', () => {
    const { dir, path } = fixture([entry]), src = new Database(path, { readonly: true }), dstPath = join(dir, 'target.db'), dst = new Database(dstPath)
    try {
      expect(buildJournalTrial(src, dst)).toEqual({ entries: 1, lines: 2, unbalancedEntries: 0, duplicateIds: 0 })
      dst.close()
      const opened = new Database(dstPath)
      try {
        expect(() => verifyJournalTrial(src, opened)).not.toThrow()
        opened.prepare('UPDATE trial_journal_lines SET debit_minor=99 WHERE position=0').run()
        expect(() => verifyJournalTrial(src, opened)).toThrow(/غير متطابق/)
      } finally { opened.close() }
    } finally { src.close(); if (dst.open) dst.close(); rmSync(dir, { recursive: true, force: true }) }
  })
  it('لا يعدل القيد غير المتوازن ويسجل التكرار، ويرفض أرقاماً غير آمنة بمعاملة ملغاة', () => {
    const { dir, path } = fixture([entry, { ...entry, lines: [{ accountCode: 'x', debit: 1, credit: 0 }] }]), src = new Database(path, { readonly: true }), dst = new Database(':memory:')
    try { expect(buildJournalTrial(src, dst)).toEqual({ entries: 2, lines: 3, unbalancedEntries: 1, duplicateIds: 1 }) } finally { src.close(); dst.close(); rmSync(dir, { recursive: true, force: true }) }
    const other = fixture([{ ...entry, lines: [{ accountCode: 'x', debit: 1.5, credit: 0 }] }]), source = new Database(other.path, { readonly: true }), target = new Database(':memory:')
    try {
      expect(() => buildJournalTrial(source, target)).toThrow(/عددية غير صالحة/)
      expect(target.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).toEqual([])
    } finally { source.close(); target.close(); rmSync(other.dir, { recursive: true, force: true }) }
  })
})
