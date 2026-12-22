import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'

describe('حماية فتح قاعدة بمخطط غير مدعوم', () => {
  for (const marker of ['migration', 'version', 'invalid-version'] as const) {
    it(`يرفض ${marker} ويحفظ اللقطة كما هي`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'shopsys-schema-guard-'))
      const path = join(dir, 'data.sqlite')
      try {
        const current = await ShopsysDatabase.open(path)
        current.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: '{"state":{"branches":[{"id":1}]}}' })
        if (marker === 'migration') current.raw.prepare('INSERT INTO migrations VALUES (?, ?, ?)').run(999, 'future', '2026-01-01')
        if (marker === 'version') current.setMeta('schema_version', '999')
        if (marker === 'invalid-version') current.setMeta('schema_version', 'unknown')
        current.close()
        await expect(ShopsysDatabase.open(path)).rejects.toThrow(/مخطط قاعدة البيانات/)
        const inspect = new Database(path, { readonly: true })
        try {
          expect(inspect.prepare('SELECT revision, payload_json FROM snapshots WHERE store_name = ?').get('shopsys-data')).toEqual({ revision: 1, payload_json: '{"state":{"branches":[{"id":1}]}}' })
          expect(inspect.pragma('integrity_check', { simple: true })).toBe('ok')
        } finally { inspect.close() }
      } finally { rmSync(dir, { recursive: true, force: true }) }
    })
  }
})
