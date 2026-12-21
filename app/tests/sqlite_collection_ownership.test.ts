// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'

const wrap = (state: object) => JSON.stringify({ state })
describe('حراسة ملكية جداول المجموعات المشتركة', () => {
  it('يرفض مجموعة جديدة باسم تملكه الإعدادات ويتراجع عن اللقطة والمرآة والتدقيق', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'collection-owner-')), db = await ShopsysDatabase.open(join(dir, 'test.db'))
    try {
      db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 0, payloadJson: wrap({ fiscalYears: [{ id: 1 }] }) })
      db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: wrap({ items: [{ id: 2 }] }) })
      const before = db.getSnapshot('shopsys-data'), mirror = db.raw.prepare('SELECT * FROM c_fiscalYears').all()
      expect(() => db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 1, payloadJson: wrap({ items: [{ id: 3 }], fiscalYears: [{ id: 8 }] }), auditEvents: [{ id: 12, at: '2026-01-01', user: 'x', kind: 'test', title: 'test' }] })).toThrow(/تعارض ملكية/)
      expect(db.getSnapshot('shopsys-data')).toEqual(before)
      expect(db.raw.prepare('SELECT * FROM c_fiscalYears').all()).toEqual(mirror)
      expect(db.raw.prepare('SELECT COUNT(*) n FROM audit_log').get()).toEqual({ n: 0 })
      expect(db.raw.prepare('SELECT payload_id FROM c_items WHERE deleted_at IS NULL').all()).toEqual([{ payload_id: 2 }])
    } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
  })
  it('يرفض حذف مجموعة متداخلة من لقطة قديمة دون مساس ببياناتها', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'collection-legacy-')), db = await ShopsysDatabase.open(join(dir, 'test.db'))
    try {
      db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 0, payloadJson: wrap({ fiscalYears: [{ id: 1 }] }) })
      db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: wrap({ items: [] }) })
      const old = wrap({ fiscalYears: [{ id: 9 }], items: [] })
      db.raw.prepare("UPDATE snapshots SET payload_json=? WHERE store_name='shopsys-data'").run(old)
      expect(() => db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 1, payloadJson: wrap({ items: [] }) })).toThrow(/تعارض ملكية/)
      expect(db.getSnapshot('shopsys-data').payloadJson).toBe(old)
      expect(db.raw.prepare('SELECT payload_json,deleted_at FROM c_fiscalYears').get()).toEqual({ payload_json: '{"id":1}', deleted_at: null })
    } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
  })
  it('يسمح بحفظ مخزنين بمجموعات مستقلة ويستمر بعد إعادة الفتح', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'collection-disjoint-')), path = join(dir, 'test.db'); let db = await ShopsysDatabase.open(path)
    try {
      db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 0, payloadJson: wrap({ fiscalYears: [] }) })
      db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: wrap({ items: [{ id: 1 }] }) })
      db.close(); db = await ShopsysDatabase.open(path)
      db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 1, payloadJson: wrap({ items: [{ id: 1 }, { id: 2 }] }) })
      expect(db.getSnapshot('shopsys-data').revision).toBe(2)
      expect(db.raw.prepare('SELECT COUNT(*) n FROM c_items WHERE deleted_at IS NULL').get()).toEqual({ n: 2 })
    } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
  })
})
