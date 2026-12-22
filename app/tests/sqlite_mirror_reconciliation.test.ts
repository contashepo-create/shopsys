import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { reconcileMirrors } from '../desktop/sqlite/mirrorReconciliation.ts'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'

describe('مطابقة المرايا للقطات', () => {
  it('تكشف نقصاً وتغييراً وتغيير الترتيب بلا كتابة أو كشف المحتوى', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mirror-audit-')), path = join(dir, 'source.db')
    try {
      const db = await ShopsysDatabase.open(path)
      db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: JSON.stringify({ state: { customers: [{ id: 1, name: 'private' }, { id: 2 }], empty: [] } }) })
      db.raw.prepare('UPDATE c_customers SET seq=CASE payload_id WHEN 1 THEN 1 ELSE 0 END').run()
      db.raw.prepare('UPDATE c_customers SET payload_json=? WHERE payload_id=2').run('{"id":2,"different":true}')
      db.raw.exec('DROP TABLE c_empty'); db.close()
      const ro = new Database(path, { readonly: true })
      try {
        const report = reconcileMirrors(ro)
        expect(report.collections.find(c => c.collection === 'customers')).toMatchObject({ snapshotRows: 2, mirrorRows: 2, changedRows: 1, orderMismatch: true })
        expect(report.collections.find(c => c.collection === 'empty')).toMatchObject({ missingTable: true })
        expect(JSON.stringify(report)).not.toContain('private')
      } finally { ro.close() }
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('يرفض الاتصال القابل للكتابة ويكتشف المفاتيح المكررة', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mirror-keys-')), path = join(dir, 'source.db')
    try {
      const db = await ShopsysDatabase.open(path)
      expect(() => reconcileMirrors(db.raw)).toThrow(/للقراءة فقط/)
      // نستخدم SQL مباشرة لأن المحرك الحالي يدمج الهويات المكررة في المرآة.
      db.raw.prepare("INSERT INTO snapshots (store_name, revision, payload_json, origin_device, origin_branch, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run('shopsys-data', 1, JSON.stringify({ state: { items: [{ id: 1 }, { id: 1 }] } }), 'device', '', '2026')
      db.close()
      const ro = new Database(path, { readonly: true })
      try { expect(reconcileMirrors(ro).collections[0]).toMatchObject({ duplicateSourceKeys: 1, missingTable: true }) } finally { ro.close() }
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

it('إعادة ترتيب سجلات ذات هوية تحفظ ترتيب المرآة وهوياتها عبر إعادة الفتح', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mirror-order-')), path = join(dir, 'source.db')
  let db = await ShopsysDatabase.open(path)
  try {
    const a = { id: 1, name: 'أ' }, b = { id: 2, name: 'ب' }
    const payload = (items: unknown[]) => JSON.stringify({ state: { items } })
    db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: payload([a, b]) })
    const before = db.raw.prepare('SELECT payload_id, snowflake_id FROM c_items ORDER BY payload_id').all()
    db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 1, payloadJson: payload([b, a]) })
    expect(db.raw.prepare('SELECT payload_id, snowflake_id FROM c_items ORDER BY payload_id').all()).toEqual(before)
    expect(db.raw.prepare('SELECT payload_id FROM c_items WHERE deleted_at IS NULL ORDER BY seq').all()).toEqual([{ payload_id: 2 }, { payload_id: 1 }])
    db.close(); db = await ShopsysDatabase.open(path)
    const ro = new Database(path, { readonly: true })
    try { expect(reconcileMirrors(ro).collections[0]).toMatchObject({ changedRows: 0, orderMismatch: false, missingRows: 0, extraRows: 0 }) } finally { ro.close() }
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})
