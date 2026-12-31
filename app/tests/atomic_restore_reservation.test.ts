import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { AtomicRestoreReservation, type AtomicRestoreAuthority } from '../desktop/sqlite/atomicRestoreReservation.ts'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'

const authority: AtomicRestoreAuthority = { senderId: 1, mainWindowId: 1, authorized: true, trusted: true, satelliteCount: 0 }
const request = { idempotencyKey: 'reserve-pair-01', snapshots: [
 { storeName: 'shopsys-app', expectedRevision: 1, payloadJson: '{"state":{"theme":"light"}}' },
 { storeName: 'shopsys-data', expectedRevision: 1, payloadJson: '{"state":{"items":[]}}' },
] }

describe('حجز عملية الاستعادة الذرية قبل توصيل Electron', () => {
 it('يرفض مصدراً غير موثوق أو غير مصرح أو نافذة أخرى أو نوافذ مفتوحة قبل أي كتابة', () => {
  let writes = 0
  const guard = new AtomicRestoreReservation({ saveSnapshotPair: () => { writes++; return { results: [], replayed: false } } })
  for (const patch of [{ senderId: 2 }, { mainWindowId: null }, { authorized: false }, { trusted: false }, { satelliteCount: 1 }]) {
   expect(() => guard.commit({ ...authority, ...patch }, request)).toThrow()
  }
  expect(writes).toBe(0); expect(guard.blocksWrites()).toBe(false)
 })
 it('يرفض كاتباً ونافذة متأخرين أثناء المعاملة ويبقى مختوماً بعد النجاح', () => {
  let guard: AtomicRestoreReservation
  guard = new AtomicRestoreReservation({ saveSnapshotPair: () => {
   expect(guard.blocksWrites()).toBe(true); expect(guard.blocksWindowOpen()).toBe(true)
   expect(() => guard.commit(authority, request)).toThrow(/أخرى/)
   return { results: [], replayed: false }
  } })
  expect(guard.commit(authority, request).replayed).toBe(false)
  expect(guard.blocksWrites()).toBe(true)
  expect(guard.mayRestart(1)).toBe(true); expect(guard.mayRestart(2)).toBe(false)
  expect(() => guard.commit(authority, request)).toThrow(/أخرى/)
 })
 it('يحرر الحجز عند فشل المعاملة، ويختمه عند نتيجة غير متزامنة ومجهولة', () => {
  const guard = new AtomicRestoreReservation({ saveSnapshotPair: () => { throw new Error('rollback') } })
  expect(() => guard.commit(authority, request)).toThrow('rollback')
  expect(guard.blocksWrites()).toBe(false)
  const uncertain = new AtomicRestoreReservation({ saveSnapshotPair: (() => Promise.resolve()) as never })
  expect(() => uncertain.commit(authority, request)).toThrow(/غير متزامنة/)
  expect(uncertain.blocksWindowOpen()).toBe(true); expect(uncertain.mayRestart(1)).toBe(true)
 })
 it('يحجز SQLite حقيقية، ويحرر الحجز ويعيد اللقطتين عند فشل منتصف الدفعة', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'restore-reservation-'))
  const db = await ShopsysDatabase.open(join(dir, 'test.db'), { backupsDir: join(dir, 'backups'), deviceId: 'test' })
  try {
   db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 0, payloadJson: '{"state":{"theme":"dark"}}' })
   db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: '{"state":{"items":[]}}' })
   const prior = db.getSnapshotPair(), guard = new AtomicRestoreReservation(db)
   db.raw.exec("CREATE TEMP TRIGGER fail_second BEFORE UPDATE ON main.snapshots WHEN NEW.store_name='shopsys-data' BEGIN SELECT RAISE(ABORT,'injected-pair-failure'); END")
   expect(() => guard.commit(authority, request)).toThrow(/injected-pair-failure/)
   expect(db.getSnapshotPair()).toEqual(prior); expect(guard.blocksWrites()).toBe(false)
   db.raw.exec('DROP TRIGGER temp.fail_second')
   expect(guard.commit(authority, request).replayed).toBe(false)
   expect(guard.blocksWrites()).toBe(true); expect(db.getSnapshotPair()[0].payloadJson).not.toBe(prior[0].payloadJson)
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
 })
})
