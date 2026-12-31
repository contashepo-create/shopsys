import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import { DesktopStateStorage } from '../src/data/persistentStorage.ts'
import { prepareDesktopRestorePairTrial } from '../src/data/desktopRestorePairTrial.ts'
import { acquireRestoreWriterBarrier, sealRestoreLocalWrites } from '../src/data/restoreWriterBarrier.ts'
import type { DesktopDatabaseBridge } from '../src/data/desktopBridge.ts'

async function fixture() {
 const dir = mkdtempSync(join(tmpdir(), 'restore-pair-trial-'))
 const db = await ShopsysDatabase.open(join(dir, 'test.db'), { deviceId: 'test', backupsDir: join(dir, 'backups') })
 const app = JSON.stringify({ state: { theme: 'dark', fiscalYears: [] }, version: 1 })
 const data = JSON.stringify({ state: { journal: [], auditLog: [], projects: [] }, version: 1 })
 db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 0, payloadJson: app })
 db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: data })
 const bridge = {
  getSnapshot: async (name: string) => db.getSnapshot(name),
  saveSnapshot: async (input: Parameters<typeof db.saveSnapshot>[0]) => db.saveSnapshot(input),
 } as DesktopDatabaseBridge
 const appStore = new DesktopStateStorage(bridge, null), dataStore = new DesktopStateStorage(bridge, null)
 return { db, dir, app, data, appStore, dataStore, close() { db.close(); rmSync(dir, { recursive: true, force: true }) } }
}
const entry = { id: 9, entryNumber: 9, date: '2026-01-01', description: 'قيد', sourceType: 'manual', sourceId: null, lines: [{ accountCode: '5108', debit: 100, credit: 0 }, { accountCode: '1101', debit: 0, credit: 100 }], createdBy: 'مالك', createdAt: '2026-01-01', reversedByEntryId: null, reversesEntryId: null }

it('يهيئ زوج استعادة مع أدلة القيد ويحفظه في معاملة واحدة على قاعدة معزولة', async () => {
 const x = await fixture(); const release = await acquireRestoreWriterBarrier()
 try {
  const appRevision = await x.appStore.prepareRestoreRevision('shopsys-app'), dataRevision = await x.dataStore.prepareRestoreRevision('shopsys-data')
  sealRestoreLocalWrites()
  const data = JSON.stringify({ state: { journal: [entry], auditLog: [], projects: [] }, version: 1 })
  const req = await prepareDesktopRestorePairTrial({ app: x.appStore, data: x.dataStore, appPayload: x.app, dataPayload: data, appRevision, dataRevision, idempotencyKey: 'restore-pair-test-01' })
  expect(req.snapshots[1].journalEntries).toMatchObject([{ id: 9 }])
  const saved = x.db.saveSnapshotPair(req)
  expect(saved.replayed).toBe(false); expect(x.db.saveSnapshotPair(req).replayed).toBe(true)
  expect(x.db.getSnapshotPair()[1].payloadJson).toBe(data)
  expect(x.db.raw.prepare('SELECT id FROM journal WHERE id=9').get()).toEqual({ id: 9 })
 } finally { release(); x.close() }
})

it('يرفض كاتباً متأخراً دون كتابة أي من لقطتي الاستعادة', async () => {
 const x = await fixture(); const other = await ShopsysDatabase.open(join(x.dir, 'test.db'), { deviceId: 'second', backupsDir: join(x.dir, 'backups') })
 const release = await acquireRestoreWriterBarrier()
 try {
  const appRevision = await x.appStore.prepareRestoreRevision('shopsys-app'), dataRevision = await x.dataStore.prepareRestoreRevision('shopsys-data')
  sealRestoreLocalWrites()
  const req = await prepareDesktopRestorePairTrial({ app: x.appStore, data: x.dataStore, appPayload: x.app, dataPayload: x.data, appRevision, dataRevision, idempotencyKey: 'restore-pair-test-02' })
  const updated = JSON.stringify({ state: { theme: 'light', fiscalYears: [] }, version: 1 })
  other.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: appRevision, payloadJson: updated })
  const before = x.db.getSnapshotPair()
  expect(() => x.db.saveSnapshotPair(req)).toThrow(/تعارض/)
  expect(x.db.getSnapshotPair()).toEqual(before)
 } finally { release(); other.close(); x.close() }
})

it('يمنع التحضير دون الحاجز، ويرجع اللقطتين عند فشل كتابة القيد', async () => {
 const x = await fixture()
 try {
  const appRevision = await x.appStore.prepareRestoreRevision('shopsys-app'), dataRevision = await x.dataStore.prepareRestoreRevision('shopsys-data')
  const input = { app: x.appStore, data: x.dataStore, appPayload: x.app, dataPayload: JSON.stringify({ state: { journal: [entry], auditLog: [], projects: [] }, version: 1 }), appRevision, dataRevision, idempotencyKey: 'restore-pair-test-03' }
  await expect(prepareDesktopRestorePairTrial(input)).rejects.toThrow(/حاجز/)
  const release = await acquireRestoreWriterBarrier()
  try {
   await expect(prepareDesktopRestorePairTrial(input)).rejects.toThrow(/حاجز/)
   sealRestoreLocalWrites(); const req = await prepareDesktopRestorePairTrial(input), before = x.db.getSnapshotPair()
   x.db.raw.exec("CREATE TEMP TRIGGER fail_restore_journal BEFORE INSERT ON main.journal BEGIN SELECT RAISE(ABORT,'restore-injected-failure'); END")
   expect(() => x.db.saveSnapshotPair(req)).toThrow(/restore-injected-failure/)
   expect(x.db.getSnapshotPair()).toEqual(before)
  } finally { release() }
 } finally { x.close() }
})

it('يرفض طلب استعادة يسقط قيداً موجوداً قبل إعداد الدفعة', async () => {
 const x = await fixture()
 try {
  const previous = JSON.stringify({ state: { journal: [entry], auditLog: [], projects: [] }, version: 1 })
  x.db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 1, payloadJson: previous, journalEntries: [entry] })
  const appRevision = await x.appStore.prepareRestoreRevision('shopsys-app'), dataRevision = await x.dataStore.prepareRestoreRevision('shopsys-data')
  const release = await acquireRestoreWriterBarrier()
  try {
   sealRestoreLocalWrites()
   await expect(prepareDesktopRestorePairTrial({ app: x.appStore, data: x.dataStore, appPayload: x.app, dataPayload: x.data, appRevision, dataRevision, idempotencyKey: 'restore-pair-test-04' })).rejects.toThrow()
   expect(x.db.getSnapshot('shopsys-data').payloadJson).toBe(previous)
   expect(x.db.raw.prepare('SELECT id FROM journal WHERE id=9').get()).toEqual({ id: 9 })
  } finally { release() }
 } finally { x.close() }
})
