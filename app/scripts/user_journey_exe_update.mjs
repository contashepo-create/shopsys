/**
 * 🖥️ رحلة مستخدم §101 التنفيذية: تثبيت 1.0.0 → يوم عمل → تحديث 1.0.1
 * يصل بترحيل مخطط → الترتيب الصارم للوثيقة (§3.3): تحديث ← نسخة احتياطية
 * قبلية ← ترحيل افتراضي ← فحص سلامة وبقاء البيانات. يرفض الإصدار الحالي
 * فتح المخطط المستقبلي؛ هذا ليس اختبار إقلاع إصدار مستقبلي فعلي.
 *
 * التشغيل: node --experimental-strip-types scripts/user_journey_exe_update.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { MIGRATIONS, SCHEMA_VERSION } from '../desktop/sqlite/schema.ts'
import { ShopsysDatabase, applyMigrationsTo } from '../desktop/sqlite/storage.ts'

let pass = 0
const ok = (name) => { pass++; console.log('  ✓', name) }

const dir = mkdtempSync(join(tmpdir(), 'shopsys-exe-update-'))
const dbPath = join(dir, 'shopsys.db')
const backupsDir = join(dir, 'backups')

/* ═══ اليوم 1: إصدار 1.0.0 — عمل حقيقي يُخزَّن ═══ */
console.log('\n═══ 1) إصدار 1.0.0: يوم عمل يُحفظ في القاعدة ═══')
{
  const db = await ShopsysDatabase.open(dbPath, { backupsDir })
  assert.equal(db.schemaVersion(), SCHEMA_VERSION)
  const entry = { id: 1, entryNumber: 1, date: '2026-10-04', description: 'مبيعات اليوم', sourceType: 'sale', sourceId: 1, lines: [{ accountCode: '1101', debit: 5000, credit: 0 }, { accountCode: '4101', debit: 0, credit: 5000 }], createdBy: 'المالك', createdAt: '2026-10-04T09:00:00', reversedByEntryId: null, reversesEntryId: null }
  const payload = JSON.stringify({ state: { sales: [{ id: 1, invoiceNumber: 'S-0001', totals: { totalMinor: 5000 } }], journal: [entry], auditLog: [{ id: 1, at: '2026-10-04T09:00:00', user: 'المالك', kind: 'sale', title: 'فاتورة' }] }, version: 25 })
  const save = db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: payload, idempotencyKey: 'day1', journalEntries: [entry], auditEvents: [{ id: 1, at: '2026-10-04T09:00:00', user: 'المالك', kind: 'sale', title: 'فاتورة' }] })
  db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 0, payloadJson: JSON.stringify({ state: { setup: { shopName: 'محل الرحلة', completed: true } }, version: 0 }) })
  assert.equal(save.revision, 1)
  db.close()
  ok('يوم العمل مخزون: لقطة shopsys-data وshopsys-app ويومية مسطحة — المخطط الحالي')
}

/* ═══ وصول التحديث 1.0.1 بترحيل افتراضي تالٍ: الترتيب الصارم ═══ */
console.log('\n═══ 2) التحديث 1.0.1 يصل بترحيل افتراضي تالٍ: نسخة ← ترحيل ← فحص ═══')
{
  /* العملية الرئيسية للنسخة الجديدة تفتح القاعدة وتطبق ترحيلها —
   * تماماً كما تفعل ShopsysDatabase.open مع MIGRATIONS القادمة */
  const raw = new Database(dbPath)
  raw.pragma('journal_mode = WAL')
  raw.pragma('foreign_keys = ON')
  const nextId = SCHEMA_VERSION + 1
  const v2 = [...MIGRATIONS, { id: nextId, name: 'رحلة الاختبار: عمود جهاز التثبيت على snapshots', sql: 'ALTER TABLE snapshots ADD COLUMN installed_by TEXT' }]
  await applyMigrationsTo(raw, backupsDir, v2)
  const backups = readdirSync(backupsDir).filter((f) => f.startsWith(`pre-migration-${nextId}-`))
  assert.equal(backups.length, 1, 'نسخة ما قبل الترحيل الإلزامية لم تُنشأ')
  const migrations = raw.prepare('SELECT id FROM migrations ORDER BY id').all()
  assert.deepEqual(migrations.map((m) => m.id), Array.from({ length: nextId }, (_, index) => index + 1), 'سجل الترحيلات ناقص')
  const cols = raw.prepare('PRAGMA table_info(snapshots)').all().map((c) => c.name)
  assert.ok(cols.includes('installed_by'), 'الترحيل الافتراضي لم يُنفَّذ')
  assert.equal(raw.pragma('integrity_check', { simple: true }), 'ok', 'سلامة القاعدة اختلت بعد الترحيل')
  raw.close()
  ok('الترتيب الصارم: نسخة قبلية موجودة ← الترحيل نُفِّذ ← integrity_check سليم')
}

/* الإصدار الحالي لا يمكنه التظاهر بأنه الإصدار المستقبلي؛ يجب أن يرفض فتحه. */
console.log('\n═══ 3) حماية المخطط المستقبلي والتحقق من بقاء البيانات ═══')
{
  await assert.rejects(ShopsysDatabase.open(dbPath, { backupsDir }), /مخطط قاعدة البيانات/)
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    const snap = db.prepare('SELECT revision, payload_json FROM snapshots WHERE store_name = ?').get('shopsys-data')
    assert.equal(snap.revision, 1)
    assert.ok(snap.payload_json.includes('S-0001'))
    assert.equal(db.prepare('SELECT COUNT(*) n FROM journal').get().n, 1)
    assert.equal(db.prepare('SELECT COUNT(*) n FROM audit_log').get().n, 1)
    assert.ok(db.prepare('SELECT payload_json FROM snapshots WHERE store_name = ?').get('shopsys-app').payload_json.includes('محل الرحلة'))
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok')
  } finally { db.close() }
  ok('الإصدار الأقدم يرفض المخطط المستقبلي والبيانات باقية — دون ادعاء اختبار فتح إصدار لم يُبن بعد')
}

/* ═══ الخلاصة ═══ */
{
  assert.ok(existsSync(dbPath))
  ok('نسخة قبلية ← ترحيل افتراضي ← بقاء البيانات ← رفض الإصدار الأقدم')
}

console.log(`\n✅ رحلة مستخدم EXE والتحديث التلقائي: ${pass} فحوصاً ناجحة`)
