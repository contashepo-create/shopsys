import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { buildShadowProjection, verifyShadowProjection } from '../desktop/sqlite/shadowProjection.ts'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'shadow-projection-'))
  const path = join(dir, 'source.db')
  const write = new Database(path)
  write.exec('CREATE TABLE snapshots (store_name TEXT PRIMARY KEY, revision INTEGER, payload_json TEXT)')
  const insert = write.prepare('INSERT INTO snapshots VALUES (?, ?, ?)')
  insert.run('shopsys-data', 7, '{"version":28,"state":{"branches":[{"id":1},{"id":2}],"sales":[{"branchId":2,"image":"data:image/png;base64,YQ=="}],"unknown":[null,0,false,[1]],"__proto__":{"safe":true},"empty":[],"settings":{"nested":1}}}')
  insert.run('shopsys-app', 9, JSON.stringify({ state: { signature: 'data:image/png;base64,Yg==' }, version: 1 }))
  insert.run('deleted', 4, null)
  write.close()
  return { dir, path }
}

describe('نموذج إسقاط اللقطات المعزول', () => {
  it('يعيد تركيب جميع اللقطات والفروع والقيم والمرفقات دون تغيير المصدر', () => {
    const { dir, path } = fixture(), source = new Database(path, { readonly: true }), target = new Database(':memory:')
    try {
      const before = source.prepare('SELECT * FROM snapshots ORDER BY store_name').all()
      expect(buildShadowProjection(source, target)).toEqual({ stores: 3, fields: 7, rows: 7 })
      expect(() => verifyShadowProjection(source, target)).not.toThrow()
      expect(source.prepare('SELECT * FROM snapshots ORDER BY store_name').all()).toEqual(before)
      target.prepare("UPDATE shadow_rows SET value_json='null' WHERE store_name='shopsys-data' AND field_index=0 AND row_index=0").run()
      expect(() => verifyShadowProjection(source, target)).toThrow(/غير متطابق/)
    } finally { source.close(); target.close(); rmSync(dir, { recursive: true, force: true }) }
  })
  it('يفشل مغلقاً ويلغي كل التغييرات إن كانت لقطة تالفة', () => {
    const { dir, path } = fixture(), writer = new Database(path)
    writer.prepare('INSERT INTO snapshots VALUES (?, ?, ?)').run('zzz-bad', 1, 'enc:v1:old'); writer.close()
    const source = new Database(path, { readonly: true }), target = new Database(':memory:')
    try {
      expect(() => buildShadowProjection(source, target)).toThrow(/تعذّر تحليل/)
      expect(target.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).toEqual([])
    } finally { source.close(); target.close(); rmSync(dir, { recursive: true, force: true }) }
  })
  it('يرفض الكتابة في هدف غير فارغ أو على ملف المصدر نفسه', () => {
    const { dir, path } = fixture(), source = new Database(path, { readonly: true }), same = new Database(path), target = new Database(':memory:')
    try {
      expect(() => buildShadowProjection(source, same)).toThrow(/الملف نفسه/)
      target.exec('CREATE TABLE existing (id INTEGER)')
      expect(() => buildShadowProjection(source, target)).toThrow(/ليست فارغة/)
      expect(() => buildShadowProjection(same, target)).toThrow(/للقراءة فقط/)
    } finally { source.close(); same.close(); target.close(); rmSync(dir, { recursive: true, force: true }) }
  })
})

it('يستمر التطابق بعد إغلاق الهدف وإعادة فتحه، ويكتشف الصفوف اليتيمة', () => {
  const { dir, path } = fixture(), targetPath = join(dir, 'target.db')
  const source = new Database(path, { readonly: true }), target = new Database(targetPath)
  try {
    buildShadowProjection(source, target)
    target.close()
    const reopened = new Database(targetPath)
    try {
      expect(() => verifyShadowProjection(source, reopened)).not.toThrow()
      reopened.prepare('INSERT INTO shadow_rows VALUES (?, ?, ?, ?)').run('unknown', 0, 0, 'null')
      expect(() => verifyShadowProjection(source, reopened)).toThrow(/غير مرتبطة/)
    } finally { reopened.close() }
  } finally { source.close(); if (target.open) target.close(); rmSync(dir, { recursive: true, force: true }) }
})
