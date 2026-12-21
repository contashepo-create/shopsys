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

it('يحفظ اللقطة دون المساس بالمرايا عند تعذر معرفة ملكية المخزن الآخر', async () => {
 const dir=mkdtempSync(join(tmpdir(),'collection-opaque-peer-')),db=await ShopsysDatabase.open(join(dir,'data.db'))
 try {
  db.saveSnapshot({storeName:'shopsys-app',expectedRevision:0,payloadJson:wrap({shared:[{id:1,owner:'app'}]})})
  const before=db.raw.prepare('SELECT * FROM c_shared').all()
  db.raw.prepare("UPDATE snapshots SET payload_json='enc:v1:old' WHERE store_name='shopsys-app'").run()
  const next=wrap({shared:[{id:1,owner:'data'}],items:[{id:5}]})
  const result=db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:next})
  expect(result.revision).toBe(1);expect(db.getSnapshot('shopsys-data').payloadJson).toBe(next)
  expect(db.raw.prepare('SELECT * FROM c_shared').all()).toEqual(before)
  expect(db.raw.prepare("SELECT name FROM sqlite_master WHERE name='c_items'").get()).toBeUndefined()
  expect(db.getMeta('collection_mirrors_deferred:shopsys-data')).toBe('1')
 } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})
it('عند فك لقطة قديمة مجهولة لا يخمن المجموعات المحذوفة أو يمحو المرايا', async () => {
 const dir=mkdtempSync(join(tmpdir(),'collection-opaque-self-')),db=await ShopsysDatabase.open(join(dir,'data.db'))
 try {
  db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:wrap({items:[{id:1}]})})
  const before=db.raw.prepare('SELECT * FROM c_items').all()
  db.raw.prepare("UPDATE snapshots SET payload_json='enc:v1:old' WHERE store_name='shopsys-data'").run()
  db.saveSnapshot({storeName:'shopsys-data',expectedRevision:1,payloadJson:wrap({items:[]})})
  expect(db.raw.prepare('SELECT * FROM c_items').all()).toEqual(before)
  expect(db.getMeta('collection_mirrors_deferred:shopsys-data')).toBe('1')
 } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})
it('تبقى علامة التأجيل بعد إعادة الفتح حتى مع زوال الغموض؛ لا يعاد بناء المرايا ضمنياً', async () => {
 const dir=mkdtempSync(join(tmpdir(),'collection-pending-')),path=join(dir,'data.db');let db=await ShopsysDatabase.open(path)
 try {
  db.saveSnapshot({storeName:'shopsys-app',expectedRevision:0,payloadJson:'enc:v1:old'})
  db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:wrap({items:[{id:1}]})})
  db.saveSnapshot({storeName:'shopsys-app',expectedRevision:1,payloadJson:wrap({fiscalYears:[]})})
  db.close();db=await ShopsysDatabase.open(path)
  db.saveSnapshot({storeName:'shopsys-data',expectedRevision:1,payloadJson:wrap({items:[{id:2}]})})
  expect(db.getSnapshot('shopsys-data').payloadJson).toBe(wrap({items:[{id:2}]}))
  expect(db.getMeta('collection_mirrors_deferred:shopsys-data')).toBe('1')
  expect(db.raw.prepare("SELECT name FROM sqlite_master WHERE name='c_items'").get()).toBeUndefined()
 } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})
it('يتراجع عن علامة التأجيل واللقطة والتدقيق إذا فشل إيصال الحفظ', async () => {
 const dir=mkdtempSync(join(tmpdir(),'collection-pending-rollback-')),db=await ShopsysDatabase.open(join(dir,'data.db'))
 try {
  db.saveSnapshot({storeName:'shopsys-app',expectedRevision:0,payloadJson:'enc:v1:old'})
  db.raw.exec("CREATE TRIGGER fail_pending_receipt BEFORE INSERT ON snapshot_save_receipts BEGIN SELECT RAISE(ABORT, 'receipt failure'); END")
  expect(()=>db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:wrap({items:[{id:1}]}),idempotencyKey:'pending-test',auditEvents:[{id:1,at:'2026',user:'م',kind:'test',title:'t'}]})).toThrow(/receipt failure/)
  expect(db.getSnapshot('shopsys-data').revision).toBe(0);expect(db.getMeta('collection_mirrors_deferred:shopsys-data')).toBeNull();expect(db.raw.prepare('SELECT COUNT(*) n FROM audit_log').get()).toEqual({n:0})
 } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})
it('يتحقق من تعارض معروف حتى عند وجود لقطة ثالثة غير قابلة للجرد', async () => {
 const dir=mkdtempSync(join(tmpdir(),'collection-known-conflict-')),db=await ShopsysDatabase.open(join(dir,'data.db'))
 try {
  db.saveSnapshot({storeName:'shopsys-app',expectedRevision:0,payloadJson:wrap({shared:[{id:1}]})})
  db.raw.prepare("INSERT INTO snapshots(store_name,revision,payload_json,origin_device,origin_branch,updated_at) VALUES('unknown',1,'enc:v1:x','x','','2026')").run()
  expect(()=>db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:wrap({shared:[{id:2}]})})).toThrow(/تعارض ملكية/)
  expect(db.getSnapshot('shopsys-data').revision).toBe(0)
 } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})

it('تأجيل مخزن يمنع تحديث مرآة قديمة يتعذر تحديد ملكيتها من مخزن آخر', async () => {
 const dir=mkdtempSync(join(tmpdir(),'collection-global-pending-')),db=await ShopsysDatabase.open(join(dir,'data.db'))
 try {
  db.saveSnapshot({storeName:'shopsys-app',expectedRevision:0,payloadJson:wrap({shared:[{id:1}]})})
  const before=db.raw.prepare('SELECT * FROM c_shared').all()
  db.raw.prepare("UPDATE snapshots SET payload_json='enc:v1:old' WHERE store_name='shopsys-app'").run()
  db.saveSnapshot({storeName:'shopsys-app',expectedRevision:1,payloadJson:wrap({settings:[]})})
  db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:wrap({shared:[{id:2}]})})
  expect(db.raw.prepare('SELECT * FROM c_shared').all()).toEqual(before)
  expect(db.getMeta('collection_mirrors_deferred:shopsys-data')).toBe('1')
 } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})

it('يرحّل لقطتين قديمتين مشفرتين عبر التخزين الفعلي دون طريق مسدود أو تغيير المرايا', async () => {
 const { DesktopStateStorage } = await import('../src/data/persistentStorage.ts')
 const { encryptLegacySnapshotForTest } = await import('./legacy_snapshot_fixture.ts')
 const dir=mkdtempSync(join(tmpdir(),'collection-legacy-pair-')),db=await ShopsysDatabase.open(join(dir,'data.db'))
 try {
  const app=wrap({fiscalYears:[{id:1}]}),data=wrap({items:[{id:2}]}),key=new Uint8Array(32).fill(9)
  db.saveSnapshot({storeName:'shopsys-app',expectedRevision:0,payloadJson:app})
  db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:data})
  const before=db.raw.prepare('SELECT * FROM c_items').all()
  const update=db.raw.prepare('UPDATE snapshots SET payload_json=? WHERE store_name=?')
  update.run(await encryptLegacySnapshotForTest(app,key),'shopsys-app');update.run(await encryptLegacySnapshotForTest(data,key),'shopsys-data')
  const bridge: import('../src/data/desktopBridge.ts').DesktopDatabaseBridge = {
   getSnapshot:async name=>db.getSnapshot(name),saveSnapshot:async input=>db.saveSnapshot(input),deleteSnapshot:async input=>db.deleteSnapshot(input),
   enqueueOutbox:async()=>({created:true}),claimOutbox:async()=>[],completeOutbox:async()=>({updated:true}),integrityCheck:async()=>({ok:true,message:'ok'}),schemaVersion:async()=>3,
  }
  const storage=new DesktopStateStorage(bridge,null,async()=>key)
  expect(await storage.getItem('shopsys-app')).toBe(app);expect(await storage.getItem('shopsys-data')).toBe(data)
  expect(db.getSnapshot('shopsys-app').payloadJson).toBe(app);expect(db.getSnapshot('shopsys-data').payloadJson).toBe(data)
  expect(db.raw.prepare('SELECT * FROM c_items').all()).toEqual(before)
  expect(db.getMeta('collection_mirrors_deferred:shopsys-app')).toBe('1')
 } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})

it('يكشف تحذير المرايا المؤجلة دون تغيير البيانات ويستمر بعد فتح القاعدة', async () => {
 const dir=mkdtempSync(join(tmpdir(),'collection-warning-')),path=join(dir,'data.db');let db=await ShopsysDatabase.open(path)
 try {
  expect(db.hasDeferredCollectionMirrors()).toBe(false)
  db.saveSnapshot({storeName:'shopsys-app',expectedRevision:0,payloadJson:'enc:v1:old'})
  expect(db.hasDeferredCollectionMirrors()).toBe(true)
  const snapshot=db.getSnapshot('shopsys-app');db.close();db=await ShopsysDatabase.open(path)
  expect(db.hasDeferredCollectionMirrors()).toBe(true);expect(db.getSnapshot('shopsys-app')).toEqual(snapshot)
 } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})
