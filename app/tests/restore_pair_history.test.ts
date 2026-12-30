import { createCipheriv, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import { AtomicRestoreReservation } from '../desktop/sqlite/atomicRestoreReservation.ts'
import { assertRestorePairHistory, commitHistoryCheckedRestorePair } from '../desktop/sqlite/restorePairHistory.ts'

const wrap = (state: object) => JSON.stringify({ state, version: 1 })
const key = Buffer.alloc(0)
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'restore-history-'))
  const db = await ShopsysDatabase.open(join(dir, 'db.sqlite'), { backupsDir: join(dir, 'backups'), deviceId: 'history-test' })
  const app = wrap({ fiscalYears: [], theme: 'dark' }), data = wrap({ journal: [], projects: [], customers: [{ id: 1 }], auditLog: [] })
  db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 0, payloadJson: app })
  db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: data })
  const request = { idempotencyKey: 'restore-history-001', snapshots: [
    { storeName: 'shopsys-app', expectedRevision: 1, payloadJson: app },
    { storeName: 'shopsys-data', expectedRevision: 1, payloadJson: data },
  ] }
  return { db, request, close: () => { db.close(); rmSync(dir, { recursive: true, force: true }) } }
}

describe('فحص مستقل لتاريخ الاستعادة تحت حجز SQLite', () => {
  it('يحفظ اللقطتين معاً عندما يصح التاريخ', async () => {
    const x = await fixture()
    try {
      expect(commitHistoryCheckedRestorePair(x.db, x.request, key).replayed).toBe(false)
      expect(x.db.getSnapshotPair().map(row => row.revision)).toEqual([2, 2])
    } finally { x.close() }
  })
  it('يرفض حذف سجل أجور مصروف في استعادة اللقطتين ولا يكتب شيئاً', async () => {
    const x = await fixture()
    try {
      const old=x.db.getSnapshot('shopsys-data')
      const paid={id:1,workerId:2,projectId:null,date:'2026-01-01',days:1,wageMinor:50000,settled:true,settlementId:10}
      x.db.saveSnapshot({storeName:'shopsys-data',expectedRevision:old.revision,payloadJson:wrap({journal:[],projects:[],customers:[{id:1}],auditLog:[],dailyWorkRecords:[paid]})})
      const before=x.db.getSnapshotPair()
      x.request.snapshots[1].expectedRevision=before[1].revision
      x.request.snapshots[1].payloadJson=wrap({journal:[],projects:[],customers:[{id:1}],auditLog:[],dailyWorkRecords:[]})
      expect(()=>commitHistoryCheckedRestorePair(x.db,x.request,key)).toThrow(/سجل الأجر/)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })
  it('يرفض إسقاط سند محفوظ حتى لو بقي دفتر اليومية', async () => {
    const x = await fixture()
    try {
      const old=x.db.getSnapshot('shopsys-data')
      x.db.saveSnapshot({storeName:'shopsys-data',expectedRevision:old.revision,payloadJson:wrap({journal:[],projects:[],customers:[{id:1}],auditLog:[],vouchers:[{id:10}]})})
      const before=x.db.getSnapshotPair()
      x.request.snapshots[1].expectedRevision=before[1].revision
      x.request.snapshots[1].payloadJson=wrap({journal:[],projects:[],customers:[{id:1}],auditLog:[],vouchers:[]})
      expect(()=>commitHistoryCheckedRestorePair(x.db,x.request,key)).toThrow(/vouchers/)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })
  it('يرفض إسقاط خطاب ضمان محفوظ في استعادة الزوج دون كتابة', async () => {
    const x=await fixture()
    try {
      const old=x.db.getSnapshot('shopsys-data'),bond={id:10,status:'active',amountMinor:1000,marginMinor:100,feesMinor:10,bank:'1101',issueDate:'2026-01-01',issueEntryId:3,settleEntryId:null}
      x.db.saveSnapshot({storeName:'shopsys-data',expectedRevision:old.revision,payloadJson:wrap({journal:[],projects:[],customers:[{id:1}],auditLog:[],bonds:[bond]})})
      const before=x.db.getSnapshotPair();x.request.snapshots[1].expectedRevision=before[1].revision
      x.request.snapshots[1].payloadJson=wrap({journal:[],projects:[],customers:[{id:1}],auditLog:[],bonds:[]})
      expect(()=>commitHistoryCheckedRestorePair(x.db,x.request,key)).toThrow(/خطاب الضمان/)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })
  it('يرفض إسقاط سجل عميل دون كتابة أي لقطة', async () => {
    const x = await fixture()
    try {
      const before = x.db.getSnapshotPair()
      x.request.snapshots[1].payloadJson = wrap({ journal: [], projects: [], customers: [], auditLog: [] })
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow(/customers/)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })
  it('يرفض كاتباً متأخراً حتى لو بقي التاريخ صالحاً', async () => {
    const x = await fixture()
    try {
      x.db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 1, payloadJson: wrap({ fiscalYears: [], theme: 'light' }) })
      const before = x.db.getSnapshotPair()
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow(/تعارض/)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })
  it('يرفض لقطة تالفة ويعيد اللقطتين عند فشل كتابة الثانية', async () => {
    const x = await fixture()
    try {
      const before = x.db.getSnapshotPair()
      x.request.snapshots[1].payloadJson = '{bad'
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow()
      x.request.snapshots[1].payloadJson = before[1].payloadJson!
      x.db.raw.exec("CREATE TEMP TRIGGER fail_second BEFORE UPDATE ON main.snapshots WHEN NEW.store_name='shopsys-data' BEGIN SELECT RAISE(ABORT,'failed-second'); END")
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow(/failed-second/)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })
  it('يفحص لقطة قديمة مشفرة بالمفتاح الصحيح ويرفض المفتاح الخاطئ', async () => {
    const x = await fixture()
    try {
      const secret = randomBytes(32), iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', secret, iv)
      const plaintext = x.request.snapshots[1].payloadJson
      const bytes = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()])
      const encrypted = `enc:v1:${iv.toString('base64url')}:${bytes.toString('base64url')}`
      const [app, data] = x.db.getSnapshotPair()
      const prior = { getSnapshotPair: () => [app, { ...data, payloadJson: encrypted }] as const }
      expect(() => assertRestorePairHistory(prior, x.request, secret)).not.toThrow()
      expect(() => assertRestorePairHistory(prior, x.request, randomBytes(32))).toThrow(/فكها/)
    } finally { x.close() }
  })
  it('يرفض تغيير قيد محفوظ حتى عند تساوي عدد القيود', async () => {
    const x = await fixture()
    try {
      const entry = { id: 19, entryNumber: 19, date: '2026-01-01', description: 'أصل', sourceType: 'manual', sourceId: null, lines: [{ accountCode: '5108', debit: 100, credit: 0 }, { accountCode: '1101', debit: 0, credit: 100 }], createdBy: 'مالك', createdAt: '2026-01-01', reversedByEntryId: null, reversesEntryId: null }
      const old = wrap({ journal: [entry], projects: [], customers: [{ id: 1 }], auditLog: [] })
      x.db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 1, payloadJson: old, journalEntries: [entry] })
      x.request.snapshots[1].expectedRevision = 2
      x.request.snapshots[1].payloadJson = wrap({ journal: [{ ...entry, description: 'معدل' }], projects: [], customers: [{ id: 1 }], auditLog: [] })
      const before = x.db.getSnapshotPair()
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow(/القيد/)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })

  it('يؤكد إعادة إرسال الدفعة المتحققة ويرفض تغييرها أو تغير المخزن بعدها', async () => {
    const x = await fixture()
    try {
      expect(commitHistoryCheckedRestorePair(x.db, x.request, key).replayed).toBe(false)
      expect(commitHistoryCheckedRestorePair(x.db, x.request, key).replayed).toBe(true)
      const changed = { ...x.request, snapshots: x.request.snapshots.map(row => ({ ...row })) }
      changed.snapshots[0].payloadJson = wrap({ fiscalYears: [], theme: 'other' })
      expect(() => commitHistoryCheckedRestorePair(x.db, changed, key)).toThrow()
      const app = x.db.getSnapshotPair()[0]
      x.db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: app.revision, payloadJson: app.payloadJson! })
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow()
    } finally { x.close() }
  })
  it('لا يعتبر إيصال دفعة قديمة غير متحققة دليلاً لصحة تاريخها', async () => {
    const x = await fixture()
    try {
      x.db.saveSnapshotPair(x.request)
      const before = x.db.getSnapshotPair()
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow(/تعارض/)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })

  it('يرفض نقص أدلة التدقيق ويتراجع، ويقبل دليلاً مطابقاً، ويرفض تغيير الجدول بعد الإيصال', async () => {
    const x = await fixture()
    try {
      const event = { id: 51, at: '2026-01-01', user: 'مالك', kind: 'test', title: 'تدقيق' }
      x.request.snapshots[1].payloadJson = wrap({ journal: [], projects: [], customers: [{ id: 1 }], auditLog: [event] })
      const before = x.db.getSnapshotPair()
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow(/التدقيق/)
      expect(x.db.getSnapshotPair()).toEqual(before)
      const withEvidence = { ...x.request, snapshots: [x.request.snapshots[0], { ...x.request.snapshots[1], auditEvents: [event] }] }
      expect(commitHistoryCheckedRestorePair(x.db, withEvidence, key).replayed).toBe(false)
      expect(commitHistoryCheckedRestorePair(x.db, withEvidence, key).replayed).toBe(true)
      x.db.raw.prepare('UPDATE audit_log SET title=? WHERE id=?').run('تغيير', event.id)
      expect(() => commitHistoryCheckedRestorePair(x.db, withEvidence, key)).toThrow(/التدقيق/)
    } finally { x.close() }
  })
  it('لا يسمح بتعديل حدث تدقيق محلي حتى إن طابق اللقطة الجديدة', async () => {
    const x = await fixture()
    try {
      const original = { id: 52, at: '2026-01-01', user: 'مالك', kind: 'test', title: 'قديم' }
      const altered = { ...original, title: 'مغيّر' }
      x.db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 1, payloadJson: wrap({ journal: [], projects: [], customers: [{ id: 1 }], auditLog: [original] }), auditEvents: [original] })
      x.request.snapshots[1].expectedRevision = 2
      x.request.snapshots[1].payloadJson = wrap({ journal: [], projects: [], customers: [{ id: 1 }], auditLog: [altered] })
      const before = x.db.getSnapshotPair()
      const request = { ...x.request, snapshots: [x.request.snapshots[0], { ...x.request.snapshots[1], auditEvents: [altered] }] }
      expect(() => commitHistoryCheckedRestorePair(x.db, request, key)).toThrow(/تغيّر حدث تدقيق/)
      expect(x.db.getSnapshotPair()).toEqual(before)
      expect(x.db.raw.prepare('SELECT title FROM audit_log WHERE id = ?').get(52)).toEqual({ title: 'قديم' })
    } finally { x.close() }
  })

  it('يتحقق من دليل القيد الجديد ويرفض دليلاً ناقصاً أو مختلفاً', async () => {
    const x = await fixture()
    try {
      const entry = { id: 77, entryNumber: 77, date: '2026-01-01', description: 'قيد', sourceType: 'manual', sourceId: null, lines: [{ accountCode: '5108', debit: 100, credit: 0 }, { accountCode: '1101', debit: 0, credit: 100 }], createdBy: 'مالك', createdAt: '2026-01-01', reversedByEntryId: null, reversesEntryId: null }
      x.request.snapshots[1].payloadJson = wrap({ journal: [entry], projects: [], customers: [{ id: 1 }], auditLog: [], treasuries: [] })
      const before = x.db.getSnapshotPair()
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, key)).toThrow(/أدلة SQLite/)
      expect(x.db.getSnapshotPair()).toEqual(before)
      const wrong = { ...entry, description: 'مختلف' }
      const request = { ...x.request, snapshots: [x.request.snapshots[0], { ...x.request.snapshots[1], journalEntries: [wrong] }] }
      expect(() => commitHistoryCheckedRestorePair(x.db, request, key)).toThrow(/لا يطابق/)
      expect(x.db.getSnapshotPair()).toEqual(before)
      request.snapshots[1] = { ...x.request.snapshots[1], journalEntries: [entry] }
      expect(commitHistoryCheckedRestorePair(x.db, request, key).replayed).toBe(false)
      expect(x.db.raw.prepare('SELECT id FROM journal WHERE id=77').get()).toEqual({ id: 77 })
    } finally { x.close() }
  })

  it('يمنع اتصال SQLite آخر من الكتابة بين فحص التاريخ وحفظ الزوج', async () => {
    const x = await fixture()
    const Database = (await import('better-sqlite3')).default
    const other = new Database(join((x.db.raw as unknown as { name: string }).name))
    other.pragma('busy_timeout = 0')
    const save = x.db.saveRestorePairWithLegacyKey.bind(x.db)
    try {
      let attempted = false
      x.db.saveRestorePairWithLegacyKey = (input, secret) => {
        attempted = true
        expect(() => other.prepare("UPDATE snapshots SET revision=revision+1 WHERE store_name='shopsys-data'").run()).toThrow(/locked/)
        return save(input, secret)
      }
      expect(commitHistoryCheckedRestorePair(x.db, x.request, key).replayed).toBe(false)
      expect(attempted).toBe(true)
      expect(x.db.getSnapshotPair().map(row => row.revision)).toEqual([2, 2])
    } finally { other.close(); x.close() }
  })

  it('يقبل استعادة لقطة سابقة مشفرة بالمفتاح الصحيح دون تعديلها عند فشل المفتاح', async () => {
    const x = await fixture()
    try {
      const secret = randomBytes(32), iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', secret, iv)
      const plain = x.request.snapshots[1].payloadJson
      const bytes = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final(), cipher.getAuthTag()])
      const encrypted = `enc:v1:${iv.toString('base64url')}:${bytes.toString('base64url')}`
      x.db.raw.prepare("UPDATE snapshots SET payload_json=? WHERE store_name='shopsys-data'").run(encrypted)
      const before = x.db.getSnapshotPair()
      expect(() => commitHistoryCheckedRestorePair(x.db, x.request, randomBytes(32))).toThrow(/فكها/)
      expect(x.db.getSnapshotPair()).toEqual(before)
      expect(commitHistoryCheckedRestorePair(x.db, x.request, secret).replayed).toBe(false)
      expect(x.db.getSnapshotPair()[1].payloadJson).toBe(plain)
      expect(commitHistoryCheckedRestorePair(x.db, x.request, secret).replayed).toBe(true)
    } finally { x.close() }
  })

  it('يربط تجربة الحجز بالتحقق الفعلي ويغلق بعد النجاح ويرفض النوافذ والمصدر غير الموثوق', async () => {
    const x = await fixture()
    try {
      const guard = new AtomicRestoreReservation({ saveSnapshotPair: input => commitHistoryCheckedRestorePair(x.db, input, key) })
      const identity = { senderId: 8, mainWindowId: 8, authorized: true, trusted: true, satelliteCount: 0 }
      const before = x.db.getSnapshotPair()
      expect(() => guard.commit({ ...identity, trusted: false }, x.request)).toThrow()
      expect(() => guard.commit({ ...identity, satelliteCount: 1 }, x.request)).toThrow()
      expect(x.db.getSnapshotPair()).toEqual(before)
      expect(guard.commit(identity, x.request).replayed).toBe(false)
      expect(guard.blocksWrites()).toBe(true)
      expect(guard.blocksWindowOpen()).toBe(true)
      expect(guard.mayRestart(8)).toBe(true)
      expect(() => guard.commit(identity, x.request)).toThrow()
    } finally { x.close() }
  })
  it('يحرر الحجز التجريبي عند رفض الأدلة ويتراجع عن اللقطتين', async () => {
    const x = await fixture()
    try {
      const guard = new AtomicRestoreReservation({ saveSnapshotPair: input => commitHistoryCheckedRestorePair(x.db, input, key) })
      const identity = { senderId: 8, mainWindowId: 8, authorized: true, trusted: true, satelliteCount: 0 }
      x.request.snapshots[1].payloadJson = wrap({ journal: [], projects: [], customers: [], auditLog: [] })
      const before = x.db.getSnapshotPair()
      expect(() => guard.commit(identity, x.request)).toThrow(/customers/)
      expect(guard.blocksWrites()).toBe(false)
      expect(x.db.getSnapshotPair()).toEqual(before)
    } finally { x.close() }
  })

  it('يحافظ على دليل تدقيق قديم موجود في SQL وحده دون اختلاقه في اللقطة', async () => {
    const x = await fixture()
    try {
      x.db.raw.prepare("INSERT INTO audit_log (id, at, user, kind, title, ref_key, origin_device, origin_branch, updated_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)").run(95, '2020', 'مالك', 'old', 'قديم', 'test', '', '2020')
      const row = x.db.raw.prepare('SELECT id, title FROM audit_log WHERE id=95').get()
      expect(commitHistoryCheckedRestorePair(x.db, x.request, key).replayed).toBe(false)
      expect(x.db.raw.prepare('SELECT id, title FROM audit_log WHERE id=95').get()).toEqual(row)
      expect(JSON.parse(x.db.getSnapshotPair()[1].payloadJson!).state.auditLog).toEqual([])
    } finally { x.close() }
  })

})
