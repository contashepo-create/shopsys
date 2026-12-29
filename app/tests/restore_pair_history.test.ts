import { createCipheriv, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import { assertRestorePairHistory, commitHistoryCheckedRestorePair } from '../desktop/sqlite/restorePairHistory.ts'

const wrap = (state: object) => JSON.stringify({ state, version: 1 })
const key = Buffer.alloc(0)
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'restore-history-'))
  const db = await ShopsysDatabase.open(join(dir, 'db.sqlite'), { backupsDir: join(dir, 'backups'), deviceId: 'history-test' })
  const app = wrap({ fiscalYears: [], theme: 'dark' }), data = wrap({ journal: [], projects: [], customers: [{ id: 1 }], auditLog: [] })
  db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 0, payloadJson: app })
  db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: data })
  const request = { idempotencyKey: 'restore-history-001', snapshots: [
    { storeName: 'shopsys-app', expectedRevision: 1, payloadJson: app },
    { storeName: 'shopsys-data', expectedRevision: 1, payloadJson: data },
  ] }
  return { db, request, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }) } }
}

describe('فحص مستقل لتاريخ الاستعادة تحت حجز SQLite', () => {
  it('يحفظ اللقطتين معاً عندما يصح التاريخ', async () => {
    const x = await fixture()
    try {
      expect(commitHistoryCheckedRestorePair(x.db, x.request, key).replayed).toBe(false)
      expect(x.db.getSnapshotPair().map(row => row.revision)).toEqual([2, 2])
    } finally { x.close() }
  })
  it('يرفض إسقاط سجل عميل دون كتابة أي لقطة', async () => {
    const x = await fixture()
    try {
      const before = x.db.getSnapshotPair()
      x.request.snapshots[1].payloadJson = wrap({ journal: [], projects: [], customers: [], auditLog: [] })
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow(/customers/)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })
  it('يرفض كاتباً متأخراً حتى لو بقي التاريخ صالحاً', async () => {
    const x = await fixture()
    try {
      x.db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 1, payloadJson: wrap({ fiscalYears: [], theme: 'light' }) })
      const before = x.db.getSnapshotPair()
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow(/تعارض/)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })
  it('يرفض لقطة تالفة ويعيد اللقطتين عند فشل كتابة الثانية', async () => {
    const x = await fixture()
    try {
      const before = x.db.getSnapshotPair()
      x.request.snapshots[1].payloadJson = '{bad'
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow()
      x.request.snapshots[1].payloadJson = before[1].payloadJson!
      x.db.raw.exec("CREATE TEMP TRIGGER fail_second BEFORE UPDATE ON main.snapshots WHEN NEW.store_name='shopsys-data' BEGIN SELECT RAISE(ABORT,'failed-second'); END")
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow(/failed-second/)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })
  it('يفحص لقطة قديمة مشفرة بالمفتاح الصحيح ويرفض المفتاح الخاطئ', async () => {
    const x = await fixture()
    try {
      const secret = randomBytes(32), iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', secret, iv)
      const plaintext = x.request.snapshots[1].payloadJson
      const bytes = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()])
      const encrypted = `enc:v1:${iv.toString('base64url')}:${bytes.toString('base64url')}`
      const [app, data] = x.db.getSnapshotPair()
      const prior = { getSnapshotPair: () => [app, { ...data, payloadJson: encrypted }] as const }
      expect(() => assertRestorePairHistory(prior, x.request, secret)).not.toThrow()
      expect(() => assertRestorePairHistory(prior, x.request, randomBytes(32))).toThrow(/فكها/)
    } finally { x.close() }
  })
  it('يرفض تغيير قيد محفوظ حتى عند تساوي عدد القيود', async () => {
    const x = await fixture()
    try {
      const entry = { id: 19, entryNumber: 19, date: '2026-01-01', description: 'أصل', sourceType: 'manual', sourceId: null, lines: [{ accountCode: '5108', debit: 100, credit: 0 }, { accountCode: '1101', debit: 0, credit: 100 }], createdBy: 'مالك', createdAt: '2026-01-01', reversedByEntryId: null, reversesEntryId: null }
      const old = wrap({ journal: [entry], projects: [], customers: [{ id: 1 }], auditLog: [] })
      x.db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 1, payloadJson: old, journalEntries: [entry] })
      x.request.snapshots[1].expectedRevision = 2
      x.request.snapshots[1].payloadJson = wrap({ journal: [{ ...entry, description: 'معدل' }], projects: [], customers: [{ id: 1 }], auditLog: [] })
      const before = x.db.getSnapshotPair()
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow(/القيد/)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })

})
