import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { inventoryDatabase } from '../desktop/sqlite/migrationInventory.ts'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'

describe('جرد القاعدة قبل الترحيل', () => {
  it('يجرد كل الحقول والفروع والمرفقات المتداخلة دون تغيير اللقطات', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'shopsys-inventory-'))
    const path = join(dir, 'data.sqlite')
    try {
      const db = await ShopsysDatabase.open(path)
      const payload = JSON.stringify({ state: { branches: [{ id: 1 }, { id: 2 }], unknownCollection: [{ image: 'data:image/png;base64,YWJj' }], config: { image: 'data:image/jpeg;base64,ZGVm' }, empty: null }, version: 28 })
      db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: payload })
      db.close()
      const read = new Database(path, { readonly: true, fileMustExist: true })
      try {
        const before = read.prepare('SELECT * FROM snapshots').all()
        const inventory = inventoryDatabase(read)
        expect(inventory.snapshots).toHaveLength(1)
        expect(inventory.snapshots[0]).toMatchObject({ storeName: 'shopsys-data', revision: 1, payloadBytes: Buffer.byteLength(payload), embeddedFiles: 2 })
        expect(inventory.snapshots[0].fields).toEqual(expect.arrayContaining([
          expect.objectContaining({ name: 'branches', kind: 'array', count: 2 }),
          expect.objectContaining({ name: 'unknownCollection', kind: 'array', count: 1 }),
          expect.objectContaining({ name: 'empty', kind: 'null' }),
        ]))
        expect(JSON.stringify(inventory)).not.toContain('YWJj')
        expect(read.prepare('SELECT * FROM snapshots').all()).toEqual(before)
        expect(inventoryDatabase(read)).toEqual(inventory)
      } finally { read.close() }
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('يرفض حمولة مشفرة أو تالفة أو حالة غير صالحة ولا يتجاوزها بصمت', () => {
    const db = new Database(':memory:')
    try {
      db.exec('CREATE TABLE snapshots(store_name TEXT, revision INTEGER, payload_json TEXT)')
      const insert = db.prepare('INSERT INTO snapshots VALUES (?, ?, ?)')
      for (const payload of ['enc:v1:abc', '{broken', '{"state":null}', '[]']) {
        db.exec('DELETE FROM snapshots')
        insert.run('shopsys-data', 1, payload)
        expect(() => inventoryDatabase(db)).toThrow()
      }
      db.exec('DELETE FROM snapshots')
      insert.run('deleted-store', 5, null)
      expect(inventoryDatabase(db).snapshots[0]).toMatchObject({ revision: 5, payloadBytes: 0, fields: [] })
    } finally { db.close() }
  })
})
