import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import { RestorePairCoordinator, type RestoreContext } from '../desktop/sqlite/restorePairCoordinator.ts'

const wrap = (state: object) => JSON.stringify({ state, version: 1 })
const pin = '123456', hash = createHash('sha256').update(`tahakam:${pin}`).digest('hex')
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'restore-coordinator-'))
  const db = await ShopsysDatabase.open(join(dir, 'main.db'), { backupsDir: join(dir, 'backup'), deviceId: 'test' })
  const app = wrap({ fiscalYears: [] }), data = wrap({ journal: [], projects: [], customers: [{ id: 3 }], auditLog: [], ownerPinHash: hash, appUsers: [] })
  db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 0, payloadJson: app })
  db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: data })
  const ctx: RestoreContext = { senderId: 1, mainWindowId: 1, authorized: true, trusted: true, satelliteCount: 0, writersDrained: true, database: db }
  const request = { idempotencyKey: 'coordinator-pair-01', snapshots: [{ storeName: 'shopsys-app', expectedRevision: 1, payloadJson: app }, { storeName: 'shopsys-data', expectedRevision: 1, payloadJson: data }] }
  const backup = async () => {
    const one = join(dir, 'one'), two = join(dir, 'two'); mkdirSync(one, { recursive: true }); mkdirSync(two, { recursive: true })
    const paths = [join(one, 'backup.db'), join(two, 'backup.db')]
    await db.raw.backup(paths[0]); await db.raw.backup(paths[1]); return paths
  }
  return { db, dir, ctx, request, backup, close() { db.close(); rmSync(dir, { recursive: true, force: true }) } }
}

describe('المنسق المعزول للاستعادة والصلاحية والنسختين', () => {
  it('يتحقق من النسخ الحقيقية ويحفظ الزوج ثم يبقى مختوماً حتى إعادة التشغيل', async () => {
    const x = await fixture()
    try {
      let coordinator: RestorePairCoordinator
      coordinator = new RestorePairCoordinator(x.db, Buffer.alloc(0), () => x.ctx, async () => {
        expect(coordinator.blocksWrites()).toBe(true); expect(coordinator.blocksWindowOpen()).toBe(true)
        return x.backup()
      })
      expect((await coordinator.restore({ senderId: 1, userId: null, pin, request: x.request })).replayed).toBe(false)
      expect(x.db.getSnapshotPair().map(row => row.revision)).toEqual([2, 2])
      expect(coordinator.blocksWrites()).toBe(true); expect(coordinator.mayRestart(1)).toBe(true); expect(coordinator.mayRestart(2)).toBe(false)
      await expect(coordinator.restore({ senderId: 1, userId: null, pin, request: x.request })).rejects.toThrow()
    } finally { x.close() }
  })
  it('يرفض نافذة أو جلسة أو قاعدة أو كاتباً غير مصفّى قبل النسخ', async () => {
    const x = await fixture()
    try {
      let calls = 0
      const coordinator = new RestorePairCoordinator(x.db, Buffer.alloc(0), () => x.ctx, async () => { calls++; return x.backup() })
      for (const patch of [{ trusted: false }, { authorized: false }, { mainWindowId: 2 }, { satelliteCount: 1 }, { writersDrained: false }, { database: null }]) {
        Object.assign(x.ctx, patch)
        await expect(coordinator.restore({ senderId: 1, userId: null, pin, request: x.request })).rejects.toThrow()
        Object.assign(x.ctx, { trusted: true, authorized: true, mainWindowId: 1, satelliteCount: 0, writersDrained: true, database: x.db })
      }
      expect(calls).toBe(0); expect(coordinator.blocksWrites()).toBe(false)
    } finally { x.close() }
  })
  it('يمنع التخمين ويمنع إعداد نسخ قبل اعتماد الصلاحية', async () => {
    const x = await fixture()
    try {
      let calls = 0
      const coordinator = new RestorePairCoordinator(x.db, Buffer.alloc(0), () => x.ctx, async () => { calls++; return x.backup() })
      for (let i = 0; i < 5; i++) await expect(coordinator.restore({ senderId: 1, userId: null, pin: '000000', request: x.request }, 1000 + i)).rejects.toThrow()
      await expect(coordinator.restore({ senderId: 1, userId: null, pin, request: x.request }, 2000)).rejects.toThrow(/محاولات/)
      expect(calls).toBe(0)
    } finally { x.close() }
  })
  it('يرفض نسخة ناقصة أو تغيّر جلسة بعد النسخ دون كتابة، ويحرر الحجز', async () => {
    const x = await fixture()
    try {
      const before = x.db.getSnapshotPair()
      const missing = new RestorePairCoordinator(x.db, Buffer.alloc(0), () => x.ctx, async () => (await x.backup()).slice(0, 1))
      await expect(missing.restore({ senderId: 1, userId: null, pin, request: x.request })).rejects.toThrow(/نسختين/)
      expect(missing.blocksWrites()).toBe(false); expect(x.db.getSnapshotPair()).toEqual(before)
      const revoked = new RestorePairCoordinator(x.db, Buffer.alloc(0), () => x.ctx, async () => { const paths = await x.backup(); x.ctx.authorized = false; return paths })
      await expect(revoked.restore({ senderId: 1, userId: null, pin, request: x.request })).rejects.toThrow()
      expect(revoked.blocksWrites()).toBe(false); expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })
  it('يرفض نسخة سابقة لتغيير متأخر في اللقطة ويبقي التغيير المحلي', async () => {
    const x = await fixture()
    try {
      const coordinator = new RestorePairCoordinator(x.db, Buffer.alloc(0), () => x.ctx, async () => {
        const paths = await x.backup()
        x.db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 1, payloadJson: wrap({ fiscalYears: [], changed: true }) })
        return paths
      })
      await expect(coordinator.restore({ senderId: 1, userId: null, pin, request: x.request })).rejects.toThrow(/لا تطابق/)
      expect(coordinator.blocksWrites()).toBe(false); expect(x.db.getSnapshotPair().map(row => row.revision)).toEqual([2, 1])
    } finally { x.close() }
  })
  it('يرفض النسخ في مجلد واحد أو نسخة تعتمد على ملفات جانبية', async () => {
    const x = await fixture()
    try {
      const before = x.db.getSnapshotPair()
      const same = new RestorePairCoordinator(x.db, Buffer.alloc(0), () => x.ctx, async () => { const paths = await x.backup(); return [paths[0], paths[0]] })
      await expect(same.restore({ senderId: 1, userId: null, pin, request: x.request })).rejects.toThrow()
      const sidecar = new RestorePairCoordinator(x.db, Buffer.alloc(0), () => x.ctx, async () => { const paths = await x.backup(); writeFileSync(paths[0] + '-wal', 'untrusted'); return paths })
      await expect(sidecar.restore({ senderId: 1, userId: null, pin, request: x.request })).rejects.toThrow(/جانبية/)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })

  it('يتراجع عن اللقطتين بعد فشل منتصف المعاملة مع الاحتفاظ بنسختي الأمان', async () => {
    const x = await fixture()
    try {
      const before = x.db.getSnapshotPair()
      x.db.raw.exec("CREATE TEMP TRIGGER fail_restore BEFORE UPDATE ON main.snapshots WHEN NEW.store_name='shopsys-data' BEGIN SELECT RAISE(ABORT,'failure-injected'); END")
      const coordinator = new RestorePairCoordinator(x.db, Buffer.alloc(0), () => x.ctx, x.backup)
      await expect(coordinator.restore({ senderId: 1, userId: null, pin, request: x.request })).rejects.toThrow(/failure-injected/)
      expect(x.db.getSnapshotPair()).toEqual(before)
      expect(coordinator.blocksWrites()).toBe(false)
      const Database = (await import('better-sqlite3')).default
      for (const dir of ['one', 'two']) {
        const copy = new Database(join(x.dir, dir, 'backup.db'), { readonly: true, fileMustExist: true })
        try { expect(copy.pragma('quick_check', { simple: true })).toBe('ok') } finally { copy.close() }
      }
    } finally { x.close() }
  })

  it('يرفض عميل الشبكة الحالي أو في النسخة قبل بدء النسخ', async () => {
    const x = await fixture()
    try {
      let calls = 0
      const coordinator = new RestorePairCoordinator(x.db, Buffer.alloc(0), () => x.ctx, async () => { calls++; return x.backup() })
      x.request.snapshots[0].payloadJson = wrap({ fiscalYears: [], lanClient: { enabled: true } })
      await expect(coordinator.restore({ senderId: 1, userId: null, pin, request: x.request })).rejects.toThrow(/عميل الشبكة/)
      x.request.snapshots[0].payloadJson = wrap({ fiscalYears: [], lanClient: { enabled: false } })
      x.db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 1, payloadJson: wrap({ fiscalYears: [], lanClient: { enabled: true } }) })
      await expect(coordinator.restore({ senderId: 1, userId: null, pin, request: x.request })).rejects.toThrow(/عميل الشبكة/)
      expect(calls).toBe(0)
    } finally { x.close() }
  })

})
