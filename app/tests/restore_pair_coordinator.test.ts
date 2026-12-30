import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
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

  it('يمنع تغيير الوضع قبل الصلاحية والنسختين وتغيّر السياق', async () => {
    const x = await fixture()
    try {
      let calls = 0
      const c = new RestorePairCoordinator(x.db, Buffer.alloc(0), () => x.ctx, async () => { calls++; return (await x.backup()).slice(0, 1) })
      await expect(c.transition({ senderId: 1, userId: null, pin: '000000', mode: 'active' })).rejects.toThrow(/صلاحية/)
      expect(calls).toBe(0)
      await expect(c.transition({ senderId: 1, userId: null, pin, mode: 'active' })).rejects.toThrow(/نسختين/)
      expect(x.db.getMeta('unified_runtime_mode')).toBeNull(); expect(c.blocksWrites()).toBe(false)
      x.ctx.writersDrained = false
      await expect(c.transition({ senderId: 1, userId: null, pin, mode: 'active' })).rejects.toThrow(/الكتّاب/)
      expect(calls).toBe(1)
    } finally { x.close() }
  })
  it('يختم التفعيل المتحقق حتى إعادة تشغيل العملية', async () => {
    const x = await fixture()
    try {
      const partialize = useAppStore.persist.getOptions().partialize!
      x.db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 1, payloadJson: wrap(partialize(useAppStore.getState()) as object) })
      x.db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 1, payloadJson: wrap({ ...useRawDataStore.getState(), ownerPinHash: hash }) })
      const c = new RestorePairCoordinator(x.db, Buffer.alloc(0), () => x.ctx, x.backup)
      await c.transition({ senderId: 1, userId: null, pin, mode: 'active' })
      expect(x.db.getMeta('unified_runtime_mode')).toBe('active')
      expect(c.blocksWrites()).toBe(true); expect(c.mayRestart(1)).toBe(true)
    } finally { x.close() }
  })

  it('يلغي التغيير داخل الحجز إذا سُحبت الجلسة بعد النسخ', async () => {
    const x = await fixture()
    try {
      const partialize = useAppStore.persist.getOptions().partialize!
      x.db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 1, payloadJson: wrap(partialize(useAppStore.getState()) as object) })
      x.db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 1, payloadJson: wrap({ ...useRawDataStore.getState(), ownerPinHash: hash }) })
      const original = x.db.transitionUnifiedRuntime.bind(x.db)
      vi.spyOn(x.db, 'transitionUnifiedRuntime').mockImplementation((mode, key, ready) => original(mode, key, () => { x.ctx.authorized = false; ready?.() }))
      const c = new RestorePairCoordinator(x.db, Buffer.alloc(0), () => x.ctx, x.backup)
      const before = x.db.getSnapshotPair()
      await expect(c.transition({ senderId: 1, userId: null, pin, mode: 'active' })).rejects.toThrow(/الصلاحية/)
      expect(x.db.getSnapshotPair()).toEqual(before)
      expect(x.db.getMeta('unified_runtime_mode')).toBeNull()
      expect(c.blocksWrites()).toBe(false)
    } finally { vi.restoreAllMocks(); x.close() }
  })

  it('يستعيد الزوج من واجهة المنسق بعد إقلاع الوضع الدائم ويحافظ على حاجز الإصدار', async () => {
    const x = await fixture(); let runtime: ShopsysDatabase | undefined
    try {
      const partialize = useAppStore.persist.getOptions().partialize!
      x.db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 1, payloadJson: wrap(partialize(useAppStore.getState()) as object) })
      x.db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 1, payloadJson: wrap({ ...useRawDataStore.getState(), ownerPinHash: hash }) })
      await x.db.transitionUnifiedRuntime('active')
      runtime = await ShopsysDatabase.open(join(x.dir, 'main.db'), { backupsDir: join(x.dir, 'backup'), deviceId: 'test' })
      const before = runtime.getSnapshotPair()
      const ctx: RestoreContext = { ...x.ctx, database: runtime }
      const live = runtime
      const c = new RestorePairCoordinator(live, Buffer.alloc(0), () => ctx, async () => {
        const one=join(x.dir,'active-one'),two=join(x.dir,'active-two');mkdirSync(one);mkdirSync(two)
        const paths=[join(one,'copy.db'),join(two,'copy.db')]
        await live.raw.backup(paths[0]);await live.raw.backup(paths[1]);return paths
      })
      const request = { idempotencyKey:'active-restore-01', snapshots:before.map(row=>({storeName:row.storeName,expectedRevision:row.revision,payloadJson:row.payloadJson!})) }
      await c.restore({ senderId:1, userId:null, pin, request })
      expect(c.mayRestart(1)).toBe(true)
      expect(live.getSnapshotPair().map(row=>row.revision)).toEqual(before.map(row=>row.revision+1))
      expect(live.schemaVersion()).toBe(9)
    } finally { runtime?.close(); x.close() }
  })

  it('يرقي الوضع الموحد القديم عبر الصلاحية والنسختين ويبقي الحاجز مختوماً', async () => {
    const x=await fixture();let active:ShopsysDatabase|undefined
    try {
      const partialize=useAppStore.persist.getOptions().partialize!
      x.db.saveSnapshot({storeName:'shopsys-app',expectedRevision:1,payloadJson:wrap(partialize(useAppStore.getState()) as object)})
      x.db.saveSnapshot({storeName:'shopsys-data',expectedRevision:1,payloadJson:wrap({...useRawDataStore.getState(),ownerPinHash:hash})})
      await x.db.transitionUnifiedRuntime('active')
      active=await ShopsysDatabase.open(join(x.dir,'main.db'),{backupsDir:join(x.dir,'backup'),deviceId:'test'})
      active.raw.transaction(()=>{
        active!.raw.exec('DROP TABLE domain_bonds; DROP TABLE domain_bond_manifest; DROP TABLE domain_project_tasks; DROP TABLE domain_project_task_manifest; DROP TABLE domain_voucher_allocations; DROP TABLE domain_voucher_transfers; DROP TABLE domain_voucher_fx; DROP TABLE domain_vouchers; DROP TABLE domain_voucher_manifest')
        active!.raw.prepare('DELETE FROM migrations WHERE id IN (7,8,9)').run()
        active!.raw.prepare("UPDATE meta SET value='6' WHERE key='schema_version'").run()
      }).immediate()
      active.close();active=await ShopsysDatabase.open(join(x.dir,'main.db'),{backupsDir:join(x.dir,'backup'),deviceId:'test'})
      const live=active,ctx:RestoreContext={...x.ctx,database:live},before=live.getSnapshotPair()
      const coordinator=new RestorePairCoordinator(live,Buffer.alloc(0),()=>ctx,async()=>{
        const one=join(x.dir,'upgrade-one'),two=join(x.dir,'upgrade-two');mkdirSync(one);mkdirSync(two)
        const paths=[join(one,'copy.db'),join(two,'copy.db')];await live.raw.backup(paths[0]);await live.raw.backup(paths[1]);return paths
      })
      await coordinator.transition({senderId:1,userId:null,pin,mode:'active'})
      expect(coordinator.mayRestart(1)).toBe(true)
      expect(live.schemaVersion()).toBe(9)
      expect(live.getSnapshotPair()).toEqual(before)
      expect(()=>live.setMeta('late','write')).toThrow(/أعد تشغيل/)
    } finally { active?.close();x.close() }
  })

  it('يرجع من الوضع الموحّد بالصلاحية والنسختين دون فقد كتابة بعد التفعيل', async () => {
    const x = await fixture(); let runtime: ShopsysDatabase | undefined, legacy: ShopsysDatabase | undefined
    try {
      const partialize = useAppStore.persist.getOptions().partialize!
      x.db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 1, payloadJson: wrap(partialize(useAppStore.getState()) as object) })
      x.db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 1, payloadJson: wrap({ ...useRawDataStore.getState(), ownerPinHash: hash }) })
      await x.db.transitionUnifiedRuntime('active')
      runtime = await ShopsysDatabase.open(join(x.dir, 'main.db'), { backupsDir: join(x.dir, 'backup'), deviceId: 'test' })
      const current=runtime.getSnapshot('shopsys-app'), app=JSON.parse(current.payloadJson!)
      app.state.theme=app.state.theme==='dark'?'light':'dark'
      runtime.saveSnapshot({storeName:'shopsys-app',expectedRevision:current.revision,payloadJson:JSON.stringify(app)})
      const before=runtime.getSnapshotPair(), live=runtime
      const ctx: RestoreContext = { ...x.ctx, database: live }
      const c = new RestorePairCoordinator(live, Buffer.alloc(0), () => ctx, async () => {
        const one=join(x.dir,'rollback-one'),two=join(x.dir,'rollback-two');mkdirSync(one);mkdirSync(two)
        const paths=[join(one,'copy.db'),join(two,'copy.db')]
        await live.raw.backup(paths[0]);await live.raw.backup(paths[1]);return paths
      })
      await c.transition({senderId:1,userId:null,pin,mode:'legacy'})
      expect(c.mayRestart(1)).toBe(true)
      runtime.close();runtime=undefined
      legacy=await ShopsysDatabase.open(join(x.dir,'main.db'), { backupsDir: join(x.dir,'backup'),deviceId:'test' })
      expect(legacy.schemaVersion()).toBe(3)
      expect(legacy.getSnapshotPair().map(row=>row.revision)).toEqual(before.map(row=>row.revision))
      expect(JSON.parse(legacy.getSnapshot('shopsys-app').payloadJson!)).toEqual(app)
    } finally { legacy?.close(); runtime?.close(); x.close() }
  })

  it('يقارن نسختي اللقطة المشفرة الفعلية ثم يستعيد في الوضع الموحّد', async () => {
    const x = await fixture(); let runtime: ShopsysDatabase | undefined
    try {
      const partialize = useAppStore.persist.getOptions().partialize!
      x.db.saveSnapshot({ storeName:'shopsys-app',expectedRevision:1,payloadJson:wrap(partialize(useAppStore.getState()) as object) })
      const plain=wrap({ ...useRawDataStore.getState(), ownerPinHash:hash }),key=randomBytes(32),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
      const encrypted=`enc:v1:${iv.toString('base64url')}:${Buffer.concat([cipher.update(plain,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64url')}`
      x.db.raw.prepare("UPDATE snapshots SET revision=revision+1,payload_json=? WHERE store_name='shopsys-data'").run(encrypted)
      await x.db.transitionUnifiedRuntime('active',key)
      runtime=await ShopsysDatabase.open(join(x.dir,'main.db'),{backupsDir:join(x.dir,'backup'),unifiedRuntimeKey:key})
      const live=runtime,before=live.getSnapshotPair(),ctx:RestoreContext={...x.ctx,database:live}
      const c=new RestorePairCoordinator(live,key,()=>ctx,async()=>{
        const one=join(x.dir,'encrypted-one'),two=join(x.dir,'encrypted-two');mkdirSync(one);mkdirSync(two)
        const paths=[join(one,'copy.db'),join(two,'copy.db')];await live.raw.backup(paths[0]);await live.raw.backup(paths[1]);return paths
      })
      const request={idempotencyKey:'encrypted-runtime-restore',snapshots:before.map(row=>({storeName:row.storeName,expectedRevision:row.revision,payloadJson:row.payloadJson!}))}
      await c.restore({senderId:1,userId:null,pin,request})
      expect(c.mayRestart(1)).toBe(true)
      expect(JSON.parse(live.getSnapshot('shopsys-data').payloadJson!)).toEqual(JSON.parse(plain))
    } finally { runtime?.close(); x.close() }
  })

})
