// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import Database from 'better-sqlite3'
import { copyDatabaseSafely } from '../desktop/databaseSafety.ts'
import { moveDatabaseWithRecovery } from '../desktop/databaseMove.ts'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'

describe('نقل SQLite المتسق دون استبدال', () => {
  it('يحفظ WAL ويغيّر المؤشر فقط بعد اكتمال النسخة المستقلة', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'move-live-')), source = join(dir, 'source.db'), dest = join(dir, 'target.db')
    const db = await ShopsysDatabase.open(source), reader = new Database(source)
    let pointer = source
    try {
      db.raw.pragma('wal_autocheckpoint=0'); reader.exec('BEGIN'); reader.prepare('SELECT count(*) FROM snapshots').get()
      db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: '{"state":{"customers":[{"id":1}]}}' })
      await moveDatabaseWithRecovery({ flush: async () => {}, close: () => db.close(), copy: () => copyDatabaseSafely(source, dest), point: () => { pointer = dest }, reopenOriginal: async () => {}, resume: () => {} })
      expect(pointer).toBe(dest); expect(existsSync(source)).toBe(true)
      const copy = new Database(dest, { readonly: true })
      try { expect(copy.pragma('integrity_check', { simple: true })).toBe('ok'); expect((copy.prepare('SELECT payload_json FROM snapshots').get() as { payload_json: string }).payload_json).toContain('customers') } finally { copy.close() }
    } finally { reader.exec('COMMIT'); reader.close(); if (db.raw.open) db.close(); rmSync(dir, { recursive: true, force: true }) }
  })
  it.each(['', '-wal', '-shm', '-journal'])('لا يغير المؤشر أو الوجهة الموجودة %s', async suffix => {
    const dir = mkdtempSync(join(tmpdir(), 'move-existing-')), source = join(dir, 'source.db'), dest = join(dir, 'target.db')
    let db = await ShopsysDatabase.open(source), pointer = source, resumed = false
    try {
      db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: '{"state":{}}' }); writeFileSync(dest + suffix, 'keep')
      await expect(moveDatabaseWithRecovery({ flush: async () => {}, close: () => db.close(), copy: () => copyDatabaseSafely(source, dest), point: () => { pointer = dest }, reopenOriginal: async () => { db = await ShopsysDatabase.open(source) }, resume: () => { resumed = true } })).rejects.toThrow()
      expect(pointer).toBe(source); expect(resumed).toBe(true); expect(readFileSync(dest + suffix, 'utf8')).toBe('keep')
      expect(db.getSnapshot('shopsys-data').payloadJson).toBe('{"state":{}}')
    } finally { if (db.raw.open) db.close(); rmSync(dir, { recursive: true, force: true }) }
  })
})
