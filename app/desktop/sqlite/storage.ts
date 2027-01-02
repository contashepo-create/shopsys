/**
 * محرك التخزين المحلي لنسخة سطح المكتب (تنفيذ مرحلة القاعدة المحلية من
 * وثيقة §101): better-sqlite3 متزامنة على userData/shopsys.db بوضع WAL،
 * بتنفيذ عقد الجسر القائم في المُصيّر (src/data/desktopBridge.ts) حرفياً:
 *   getSnapshot / saveSnapshot (رقم إصدار تفاؤلي + مفتاح تكرار.idempotency)
 *   deleteSnapshot (إبطال اللقطة لا حذف أثرها) · outbox جاهزة لـ§103
 *   integrityCheck / schemaVersion
 *
 * مبادئ الوثيقة المطبقة هنا:
 *   • محلي أولاً: كل حفظ transaction واحدة — إما كلها أو لا شيء.
 *   • كتابة انتقائية: المجموعات المتغيرة فقط تُكتب في جداولها (فرق الحمولات).
 *   • لا حذف أبداً: حذف صف = وسم deleted_at — الأثر يبقى للتدقيق والدمج.
 *   • أعمدة النسب origin_device/origin_branch/updated_at على كل جدول.
 *   • Snowflake كهوية صف (53-بت آمنة تحت 2⁵³) — وثيقة §3.4.
 *   • ترقيم المستندات: فهرس فريد (فرع، نوع، رقم) يُملأ من الحقول المعروفة.
 *   • نسخة احتياطية إلزامية قبل أي ترحيل مخطط.
 */
import Database from 'better-sqlite3'
import { linkSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { COLLECTION_TABLE_SQL, DOC_NUMBER_FIELDS, MIGRATIONS, SCHEMA_VERSION } from './schema.ts'
import { SnowflakeGenerator } from './snowflake.ts'
import { projectJournalEntryLines, assertJournalLineProjectionCurrent } from './journalLinesProjection.ts'
import { materializeUnifiedDomain, upgradeLegacyProjectCostProjection } from './unifiedDomainMigration.ts'
import { readVerifiedUnifiedSnapshots, readVerifiedUnifiedState, readArchivedUnifiedState, type VerifiedDomainSnapshot } from './unifiedDomainReader.ts'
import { refreshUnifiedDomain } from './unifiedDomainRefresh.ts'
import { detectProjectTaskProgressCommand,applyProjectTaskProgressCommand,normalizeProjectTaskProgressCommand,buildVerifiedTaskProgressSession,applyProjectTaskProgressExplicit } from './projectTaskCommand.ts'
import { normalizeDailyWorkRecordCommand,applyDailyWorkRecordExplicit,normalizeDailyWorkUpdateCommand,applyDailyWorkUpdateExplicit,normalizeDailyWorkSettleCommand,applyDailyWorkSettleExplicit } from './dailyWorkCommand.ts'
import { normalizeBoqAddCommand,applyBoqAddExplicit,normalizeBoqUpdateCommand,applyBoqUpdateExplicit } from './boqCommand.ts'
import { normalizeBondIssueCommand,applyBondIssueExplicit,normalizeBondUpdateCommand,applyBondUpdateExplicit,normalizeBondSettleCommand,applyBondSettleExplicit } from './bondCommand.ts'
import { optionalUnifiedDomainSql,createOptionalUnifiedDomainSql,createMissingOptionalUnifiedDomainSql,dropOptionalUnifiedDomainSql } from './optionalUnifiedDomainSql.ts'
import { populateOptionalUnifiedDomain } from './optionalUnifiedDomainUpgrade.ts'
import { decryptSnapshot } from '../snapshotKeyProbe.ts'
import { assertRestorePairHistory } from './restorePairHistory.ts'
import { assertRestoreEvidence, readRestoreEvidence, type RestoreEvidenceBefore } from './restorePairEvidence.ts'

/* ── عقد الجسر (مطابق لـ src/data/desktopBridge.ts — المصدر: المُصيّر) ── */
export interface SnapshotDto {
  storeName: string
  revision: number
  payloadJson: string | null
  updatedAt: string | null
}

export interface AuditEventDto {
  id: number
  at: string
  user: string
  kind: string
  title: string
  refKey?: string
}

export interface JournalLineDto {
  accountCode: string
  debit: number
  credit: number
  note?: string
  costCenterId?: number | null
  partyKind?: 'customer' | 'supplier' | null
  partyId?: number | null
  relatedBranchId?: number | null
}

export interface JournalEntryDto {
  id: number
  entryNumber: number
  date: string
  description: string
  sourceType: string
  sourceId: number | null
  lines: readonly JournalLineDto[]
  createdBy: string
  createdAt: string
  reversedByEntryId: number | null
  reversesEntryId: number | null
}

export interface SaveSnapshotInput {
  storeName: string
  expectedRevision: number
  payloadJson: string
  idempotencyKey?: string
  auditEvents?: readonly AuditEventDto[]
  journalEntries?: readonly JournalEntryDto[]
  /** أمر علائقي صريح لتقدم المهمة (المرحلة 3.3): يكتب صفوف المجال من
   * مدخلات محددة وجلسة متحقق منها داخل المعاملة، بدل اكتشاف فرق اللقطة. */
  projectTaskProgressCommand?: unknown
  /** أمر علائقي صريح لإضافة سجل عمل يومي (المرحلة 3.4): يكتب صف السجل
   * وشجرة التوافق ودليل التكرار داخل المعاملة، بدل استبدال الحمولة كاملة. */
  dailyWorkRecordCommand?: unknown
  /** أمر علائقي صريح لتعديل سجل عمل يومي (المرحلة 3.5): يكتب التعديل داخل
   * المعاملة مع تحديث شجرة التوافق، بدل استبدال الحمولة كاملة. */
  dailyWorkUpdateCommand?: unknown
  /** أمر علائقي صريح لتسوية أجور عامل (المرحلة 3.5): يصرف الأجور غير المسددة
   * بقيد محاسبي واحد في المعاملة، بدل استبدال الحمولة كاملة. */
  dailyWorkSettleCommand?: unknown
  /** أمر علائقي صريح لإضافة بند كميات (المرحلة 3.6): يكتب صف البند وشجرة
   * التوافق ودليل التكرار داخل المعاملة، بدل استبدال الحمولة كاملة. */
  boqAddCommand?: unknown
  /** أمر علائقي صريح لتعديل بند كميات (المرحلة 3.6): يكتب التعديل داخل
   * المعاملة مع تحديث شجرة التوافق، بدل استبدال الحمولة كاملة. */
  boqUpdateCommand?: unknown
  /** أمر علائقي صريح لإصدار خطاب ضمان (المرحلة 3.7): يكتب قيد الإصدار وصف
   * الخطاب وشجرة التوافق ودليل التكرار داخل المعاملة، بدل استبدال الحمولة كاملة. */
  bondIssueCommand?: unknown
  /** أمر علائقي صريح لتعديل خطاب ضمان نشط (المرحلة 3.7): يكتب التعديل داخل
   * المعاملة مع تحديث شجرة التوافق، بدل استبدال الحمولة كاملة. */
  bondUpdateCommand?: unknown
  /** أمر علائقي صريح لتسوية خطاب ضمان (المرحلة 3.7): يكتب قيد التسوية (إن
   * وُجد هامش) وتحديث الحالة وشجرة التوافق داخل المعاملة، بدل استبدال الحمولة كاملة. */
  bondSettleCommand?: unknown
}

export interface OutboxEventDto {
  id: string
  aggregateType: string
  aggregateId: string
  eventType: string
  payloadJson: string
  status: 'pending' | 'sending' | 'sent' | 'failed'
  attempts: number
  nextAttemptAt: string | null
  createdAt: string
  sentAt: string | null
}

// الإصدار 4 حاجز توافق اختياري خاص بالتشغيل الموحّد، لا يُطبّق على القاعدة القديمة تلقائياً.
const UNIFIED_GUARD_VERSION = 4
const OPTIONAL_DOMAIN_GUARD_VERSION = 5
const SURVEY_DOMAIN_GUARD_VERSION = 6
const VOUCHER_DOMAIN_GUARD_VERSION = 7
const TASK_DOMAIN_GUARD_VERSION = 8
const BOND_DOMAIN_GUARD_VERSION = 9
const COMPATIBLE_MIGRATIONS = [...MIGRATIONS, { id: UNIFIED_GUARD_VERSION }, { id: OPTIONAL_DOMAIN_GUARD_VERSION }, { id: SURVEY_DOMAIN_GUARD_VERSION }, { id: VOUCHER_DOMAIN_GUARD_VERSION }, { id: TASK_DOMAIN_GUARD_VERSION }, { id: BOND_DOMAIN_GUARD_VERSION }]
const COLLECTION_PREFIX = 'c_'
const nowIso = () => new Date().toISOString()

function collectionTable(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`اسم مجموعة غير صالح للتخزين: ${name}`)
  return COLLECTION_PREFIX + name
}

/** الحالة من حمولة persist — تتقبل الشكلين {state,version} والحالة المباشرة */
function persistedState(payloadJson: string | null): Record<string, unknown> | null {
  if (!payloadJson) return null
  try {
    const parsed: unknown = JSON.parse(payloadJson)
    if (!parsed || typeof parsed !== 'object') return null
    const wrapped = parsed as { state?: unknown }
    const state = wrapped.state && typeof wrapped.state === 'object' ? wrapped.state : parsed
    return state as Record<string, unknown>
  } catch {
    return null
  }
}

/** فحص ضيق للقطات الدفعة، لا يتكفل بصحة أدلتها المالية. */
function pairSnapshotState(payload: string): Record<string, unknown> {
  let value: unknown
  try { value = JSON.parse(payload) as unknown } catch { throw new Error('حمولة اللقطة ليست JSON صالحاً') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('حمولة اللقطة ليست كائناً صالحاً')
  const record = value as Record<string, unknown>
  if ('state' in record) {
    if (!record.state || typeof record.state !== 'object' || Array.isArray(record.state)) throw new Error('حالة اللقطة ليست كائناً صالحاً')
    return record.state as Record<string, unknown>
  }
  return record
}

export interface OpenOptions {
  /** جهاز المنشأ — ثابت للجهاز يُخزن في meta ويغذي Snowflake وأعمدة النسب */
  deviceId?: string
  /** رمز الفرع — يبقى فارغاً في هذه المرحلة ويُضبط في §103 */
  branchCode?: string
  /** مجلد النسخ الاحتياطية (نسخة ما قبل الترحيل) — افتراضياً بجوار القاعدة */
  backupsDir?: string
  /** تفعيل تجريبي صريح لقاعدة مُرحّلة ومتحقق منها مسبقاً. */
  unifiedRuntime?: { key?: Buffer }
  /** مفتاح اختياري عند فتح قاعدة اختير تشغيلها الموحد سابقاً. */
  unifiedRuntimeKey?: Buffer
}

export class ShopsysDatabase {
  private readonly snowflake: SnowflakeGenerator
  private readonly deviceId: string
  private readonly branchCode: string
  private readonly backupsDir: string
  private readonly db: Database.Database
  private readonly unifiedRuntime: { key?: Buffer } | undefined
  private lifecycleSealed = false
  private readonly openedLifecycleMode: string | null
  private readonly openedSchemaVersion: string | null

  private assertLifecycleWritable(): void {
    if (this.isLifecycleSealed()) throw new Error('تغيّر وضع القاعدة — أغلق الاتصال وأعد تشغيل البرنامج قبل الكتابة')
  }

  private constructor(db: Database.Database, deviceId: string, branchCode: string, backupsDir: string, unifiedRuntime?: { key?: Buffer }) {
    this.db = db
    this.openedLifecycleMode = readMeta(db, 'unified_runtime_mode')
    this.openedSchemaVersion = readMeta(db, 'schema_version')
    this.unifiedRuntime = unifiedRuntime
    this.deviceId = deviceId
    this.branchCode = branchCode
    this.backupsDir = backupsDir
    this.snowflake = new SnowflakeGenerator(deviceNumber(deviceId))
  }

  get raw(): Database.Database {
    return this.db
  }

  get origin(): { device: string; branch: string } {
    return { device: this.deviceId, branch: this.branchCode }
  }

  /** يفتح القاعدة ويشغّل الترحيلات الناقصة (بنسخة احتياطية قبلية إلزامية) */
  static async open(dbPath: string, options: OpenOptions = {}): Promise<ShopsysDatabase> {
    const db = new Database(dbPath)
    try {
      // قبل تغيير وضع journal أو أي كتابة: قاعدة أحدث ليست تلفاً ولا يجوز تخفيضها.
      assertCompatibleSchema(db)
      db.pragma('journal_mode = WAL')
      db.pragma('synchronous = NORMAL')
      db.pragma('busy_timeout = 5000')
      db.pragma('foreign_keys = ON')

      const backupsDir = options.backupsDir ?? join(dirname(dbPath), 'backups')
      mkdirSync(backupsDir, { recursive: true })
      await applyMigrationsTo(db, backupsDir)
      const mode = readMeta(db, 'unified_runtime_mode')
      if (mode !== null && mode !== 'active') throw new Error('حالة تشغيل المجال غير معروفة — لم تُفتح القاعدة')
      const guarded = Boolean(db.prepare('SELECT 1 FROM migrations WHERE id=?').get(UNIFIED_GUARD_VERSION))
      if ((mode === 'active') !== guarded) throw new Error('حاجز توافق وضع المجال غير متطابق — لم تُفتح القاعدة')
      const runtime = options.unifiedRuntime ?? (mode === 'active' ? { key: options.unifiedRuntimeKey } : undefined)
      if (runtime) readVerifiedUnifiedState(db, runtime.key)
      return new ShopsysDatabase(db, options.deviceId ?? readOrCreateDeviceId(db), options.branchCode ?? readMeta(db, 'branch_code') ?? '', backupsDir, runtime)
    } catch (error) {
      db.close()
      throw error
    }
  }

  /** يبني إسقاطاً موحداً مع نسخة قبلية؛ تبقى اللقطات مصدر التشغيل حتى تغيير مسارات القراءة والكتابة. */
  async migrateUnifiedSnapshots(key?:Buffer): Promise<{backupPath:string;tables:number;rows:number}> {
    this.assertLifecycleWritable()
    const migrated=await withVerifiedMigrationReservation(this.db,this.backupsDir,100,()=>{
      this.assertLifecycleWritable()
      const result=materializeUnifiedDomain(this.db,key)
      // افحص الإسقاط الملفي لا نسخة الذاكرة فقط، داخل المعاملة قبل اعتمادها.
      this.getVerifiedUnifiedSnapshotPair(key)
      if(this.db.pragma('integrity_check',{simple:true})!=='ok')throw new Error('فشل فحص سلامة قاعدة المجال — أُلغي الترحيل')
      return result
    })
    return {backupPath:migrated.backupPath,...migrated.result}
  }

  /**
   * نقطة رجوع مستقلة من الحالة الحالية، بعد التحقق من المجال وكل محتوى النسخة
   * تحت حجز SQLite. لا تستبدل الملف الحي ولا تمنع كتابات تحدث بعد رجوع الدالة.
   */
  async createUnifiedRollbackCopy(key?: Buffer): Promise<{ backupPath: string; revisions: { storeName: string; revision: number }[] }> {
    this.getVerifiedUnifiedSnapshotPair(key)
    const { backupPath, result } = await withVerifiedMigrationReservation(this.db, this.backupsDir, 102, () => {
      const snapshots = this.getVerifiedUnifiedSnapshotPair(key)
      if (this.db.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('فشل فحص القاعدة قبل إنشاء نقطة الرجوع')
      return snapshots.map(({ storeName, revision }) => ({ storeName, revision }))
    })
    // الحجز السابق طابق جميع الجداول. نتحقق أيضاً من صلاحية إسقاط الملف المنفصل
    // حتى لا نقدم نسخة لا يستطيع المسار الموحد إعادة قراءتها.
    const copy = new Database(backupPath, { fileMustExist: true })
    try {
      copy.pragma('foreign_keys = ON')
      copy.transaction(() => {
        assertCompatibleSchema(copy)
        const snapshots = readVerifiedUnifiedSnapshots(copy, key)
        if (snapshots.some((row, i) => row.storeName !== result[i]?.storeName || row.revision !== result[i]?.revision)) throw new Error('نقطة الرجوع لا تطابق مراجعات القاعدة المتحققة')
        const marker = readMeta(copy, 'unified_runtime_mode')
        if (marker !== null && marker !== 'active') throw new Error('حالة تشغيل نقطة الرجوع غير معروفة')
        // نُعطّل الاختيار في النسخة المستقلة فقط، دون تغيير اللقطات أو الأدلة.
        if (marker === 'active') {
          dropOptionalUnifiedDomainSql(copy)
          copy.prepare('DELETE FROM migrations WHERE id=?').run(BOND_DOMAIN_GUARD_VERSION)
          copy.prepare('DELETE FROM migrations WHERE id=?').run(TASK_DOMAIN_GUARD_VERSION)
          copy.prepare('DELETE FROM migrations WHERE id=?').run(VOUCHER_DOMAIN_GUARD_VERSION)
          copy.prepare('DELETE FROM migrations WHERE id=?').run(SURVEY_DOMAIN_GUARD_VERSION)
          copy.prepare('DELETE FROM migrations WHERE id=?').run(OPTIONAL_DOMAIN_GUARD_VERSION)
          const removed = copy.prepare('DELETE FROM migrations WHERE id=?').run(UNIFIED_GUARD_VERSION)
          if (removed.changes !== 1) throw new Error('حاجز توافق نقطة الرجوع مفقود')
          copy.prepare("DELETE FROM meta WHERE key='unified_runtime_mode'").run()
          copy.prepare("INSERT INTO meta(key,value) VALUES('schema_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(SCHEMA_VERSION))
        }
        if (copy.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('فشل فحص سلامة نقطة الرجوع')
      }).immediate()
    } finally { copy.close() }
    return { backupPath, revisions: result }
  }

  /** تحضير تفعيل/إيقاف دائم في معاملة؛ يجب إغلاق هذا الاتصال فور النجاح. */
  isLifecycleSealed(): boolean {
    if (this.lifecycleSealed) return true
    try { return readMeta(this.db, 'unified_runtime_mode') !== this.openedLifecycleMode || readMeta(this.db, 'schema_version') !== this.openedSchemaVersion }
    catch { return true }
  }

  async transitionUnifiedRuntime(mode: 'active' | 'legacy', key?: Buffer, assertReady?: () => void): Promise<{ backupPath: string }> {
    this.assertLifecycleWritable()
    if (mode !== 'active' && mode !== 'legacy') throw new Error('وضع تشغيل المجال غير صالح')
    const result = await withVerifiedMigrationReservation(this.db, this.backupsDir, 103, () => {
      this.assertLifecycleWritable()
      assertCompatibleSchema(this.db)
      assertReady?.()
      const current = readMeta(this.db, 'unified_runtime_mode')
      if (current !== null && current !== 'active') throw new Error('حالة تشغيل المجال غير معروفة')
      if (mode === 'active' && current === 'active') {
        // ترقية صريحة من مخطط موحّد سابق دون الرجوع للوضع القديم. النوافذ
        // صُرّفت والنسخة طوبقت قبل الحجز؛ يبقى تاريخ المجال السابق بلا حذف.
        const version=Number(readMeta(this.db,'schema_version'))
        if(!Number.isSafeInteger(version)||version<UNIFIED_GUARD_VERSION||version>=BOND_DOMAIN_GUARD_VERSION)throw new Error('وضع تشغيل المجال المطلوب مفعّل بالفعل')
        const verified=readVerifiedUnifiedState(this.db,key)
        const existing=createMissingOptionalUnifiedDomainSql(this.db)
        populateOptionalUnifiedDomain(this.db,verified.roots,existing)
        this.getVerifiedUnifiedSnapshotPair(key)
        for(const [id,name] of [[OPTIONAL_DOMAIN_GUARD_VERSION,'حاجز مجالات اليومية والكميات'],[SURVEY_DOMAIN_GUARD_VERSION,'حاجز مجال الحصر'],[VOUCHER_DOMAIN_GUARD_VERSION,'حاجز مجال السندات'],[TASK_DOMAIN_GUARD_VERSION,'حاجز مهام المشروع'],[BOND_DOMAIN_GUARD_VERSION,'حاجز خطابات الضمان']] as const){
          if(id>version)this.db.prepare('INSERT INTO migrations(id,name,at) VALUES(?,?,?)').run(id,name,nowIso())
        }
        this.db.prepare("UPDATE meta SET value=? WHERE key='schema_version'").run(String(BOND_DOMAIN_GUARD_VERSION))
        if(this.db.pragma('integrity_check',{simple:true})!=='ok')throw new Error('فشل فحص سلامة القاعدة — أُلغيت ترقية المجال')
        return
      }
      if ((mode === 'active') === (current === 'active')) throw new Error('وضع تشغيل المجال المطلوب مفعّل بالفعل')
      if (mode === 'active') {
        const exists = this.db.prepare("SELECT 1 FROM sqlite_master WHERE name GLOB 'domain_*' LIMIT 1").get()
        if (!exists) materializeUnifiedDomain(this.db, key)
        else {
          const info = this.db.prepare('SELECT stale FROM domain_migration_info WHERE id=1').get() as { stale: number } | undefined
          if (info?.stale === 1) {
            const archived = readArchivedUnifiedState(this.db, key), current = this.getSnapshotPair()
            if (current.some(row => row.payloadJson === null)) throw new Error('لا يمكن إعادة تفعيل إسقاط بعد حذف لقطة — راجع النسخ')
            const evidenceJson = readMeta(this.db, 'unified_rollback_sql_evidence')
            if (!evidenceJson) throw new Error('أدلة SQLite عند الرجوع مفقودة — راجع النسخ')
            let evidence: RestoreEvidenceBefore
            try { evidence = JSON.parse(evidenceJson) as RestoreEvidenceBefore } catch { throw new Error('أدلة SQLite عند الرجوع تالفة') }
            if (!evidence || !Array.isArray(evidence.journal) || !Array.isArray(evidence.audit)) throw new Error('أدلة SQLite عند الرجوع غير صالحة')
            const digest = createHash('sha256').update(JSON.stringify([archived.roots, evidenceJson])).digest('hex')
            if (readMeta(this.db, 'unified_rollback_roots_digest') !== digest) throw new Error('لا يمكن إثبات أصل الإسقاط المتقادم — راجع النسخ')
            const oldPair = current.map(row => ({ ...row, payloadJson: archived.roots[row.storeName as 'shopsys-app' | 'shopsys-data'] })) as [SnapshotDto, SnapshotDto]
            const request = { idempotencyKey: 'reactivation-history-check', snapshots: current.map(row => ({ storeName: row.storeName, expectedRevision: row.revision, payloadJson: row.payloadJson! })) }
            assertRestorePairHistory({ getSnapshotPair: () => oldPair }, request, key ?? Buffer.alloc(0))
            const dataPayload = current[1].payloadJson!
            const plain = dataPayload.startsWith('enc:') ? decryptSnapshot(dataPayload, key ?? Buffer.alloc(0)) : dataPayload
            const root = JSON.parse(plain) as { state?: Record<string, unknown> }
            if (!root.state || typeof root.state !== 'object') throw new Error('حالة البيانات غير صالحة')
            const oldData = JSON.parse(archived.roots['shopsys-data']) as { state?: { journal?: { id?: number }[] } }
            const archivedIds = new Set((Array.isArray(oldData.state?.journal) ? oldData.state.journal : []).map(row => row.id))
            const actualEvidence = readRestoreEvidence(this.db)
            const currentJournal = new Map(actualEvidence.journal.map(row => [row.id, row]))
            for (const old of evidence.journal) {
              const current = currentJournal.get(old.id)
              if (old.reversed_by_entry_id !== current?.reversed_by_entry_id && !archivedIds.has(old.id as number)) throw new Error('تغيّرت علامة عكس لقيد محفوظ في SQLite وحدها — راجع التاريخ')
            }
            assertRestoreEvidence(this.db, root.state, evidence)
            refreshUnifiedDomain(this.db, archived.roots, key)
          }
        }
        const verified = readVerifiedUnifiedState(this.db,key)
        createOptionalUnifiedDomainSql(this.db)
        populateOptionalUnifiedDomain(this.db,verified.roots)
        this.getVerifiedUnifiedSnapshotPair(key)
        this.db.prepare("DELETE FROM meta WHERE key IN ('unified_rollback_roots_digest','unified_rollback_sql_evidence')").run()
        this.db.prepare("INSERT INTO meta(key,value) VALUES('unified_runtime_mode','active')").run()
        this.db.prepare('INSERT INTO migrations(id,name,at) VALUES(?,?,?)').run(UNIFIED_GUARD_VERSION, 'حاجز توافق التشغيل الموحّد', nowIso())
        this.db.prepare('INSERT INTO migrations(id,name,at) VALUES(?,?,?)').run(OPTIONAL_DOMAIN_GUARD_VERSION, 'حاجز مجالات اليومية والكميات', nowIso())
        this.db.prepare('INSERT INTO migrations(id,name,at) VALUES(?,?,?)').run(SURVEY_DOMAIN_GUARD_VERSION, 'حاجز مجال الحصر', nowIso())
        this.db.prepare('INSERT INTO migrations(id,name,at) VALUES(?,?,?)').run(VOUCHER_DOMAIN_GUARD_VERSION, 'حاجز مجال السندات', nowIso())
        this.db.prepare('INSERT INTO migrations(id,name,at) VALUES(?,?,?)').run(TASK_DOMAIN_GUARD_VERSION, 'حاجز مهام المشروع', nowIso())
        this.db.prepare('INSERT INTO migrations(id,name,at) VALUES(?,?,?)').run(BOND_DOMAIN_GUARD_VERSION, 'حاجز خطابات الضمان', nowIso())
        this.db.prepare("INSERT INTO meta(key,value) VALUES('schema_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(BOND_DOMAIN_GUARD_VERSION))
      } else {
        const archived = readVerifiedUnifiedState(this.db, key)
        const evidenceJson = JSON.stringify(readRestoreEvidence(this.db))
        const digest = createHash('sha256').update(JSON.stringify([archived.roots, evidenceJson])).digest('hex')
        this.db.prepare("INSERT INTO meta(key,value) VALUES('unified_rollback_sql_evidence',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(evidenceJson)
        this.db.prepare("INSERT INTO meta(key,value) VALUES('unified_rollback_roots_digest',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(digest)
        dropOptionalUnifiedDomainSql(this.db)
        this.db.prepare('DELETE FROM migrations WHERE id=?').run(BOND_DOMAIN_GUARD_VERSION)
        this.db.prepare('DELETE FROM migrations WHERE id=?').run(TASK_DOMAIN_GUARD_VERSION)
        this.db.prepare('DELETE FROM migrations WHERE id=?').run(VOUCHER_DOMAIN_GUARD_VERSION)
        this.db.prepare('DELETE FROM migrations WHERE id=?').run(SURVEY_DOMAIN_GUARD_VERSION)
        this.db.prepare('DELETE FROM migrations WHERE id=?').run(OPTIONAL_DOMAIN_GUARD_VERSION)
        if (this.db.prepare('DELETE FROM migrations WHERE id=?').run(UNIFIED_GUARD_VERSION).changes !== 1) throw new Error('حاجز توافق وضع المجال مفقود')
        this.db.prepare("DELETE FROM meta WHERE key='unified_runtime_mode'").run()
        this.db.prepare("INSERT INTO meta(key,value) VALUES('schema_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(SCHEMA_VERSION))
      }
      if (this.db.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('فشل فحص سلامة القاعدة — أُلغي تغيير وضع التشغيل')
    })
    this.lifecycleSealed = true
    return { backupPath: result.backupPath }
  }

  /** ترقية اختبارية منفصلة للإسقاط القديم بعد نسخة وقفل؛ لا تُفعّل تلقائياً. */
  async upgradeLegacyUnifiedProjectCosts(key?:Buffer):Promise<{backupPath:string}> {
    this.assertLifecycleWritable()
    const migrated=await withVerifiedMigrationReservation(this.db,this.backupsDir,101,()=>{
      this.assertLifecycleWritable()
      upgradeLegacyProjectCostProjection(this.db)
      this.getVerifiedUnifiedSnapshotPair(key)
      if(this.db.pragma('integrity_check',{simple:true})!=='ok')throw new Error('فشل فحص قاعدة المجال — أُلغيت الترقية')
    })
    return {backupPath:migrated.backupPath}
  }

  /** قراءة تجريبية متحققة للمراجعة فقط؛ ليست مسار ترطيب التطبيق بعد. */
  getVerifiedUnifiedSnapshotPair(key?:Buffer): readonly [VerifiedDomainSnapshot,VerifiedDomainSnapshot] {
    return readVerifiedUnifiedSnapshots(this.db,key)
  }

  /** تجربة حصرية للكتابة الموحدة؛ لا تحل محل الحفظ المستخدم في التطبيق بعد. */
  saveSnapshotWithUnifiedDomain(input:SaveSnapshotInput,key?:Buffer): {revision:number;updatedAt:string;replayed?:boolean} {
    this.assertLifecycleWritable()
    if(input.storeName!=='shopsys-data' && input.storeName!=='shopsys-app')throw new Error('مخزن غير مدعوم في تحديث المجال')
    return this.db.transaction(()=>{
      const verified=readVerifiedUnifiedState(this.db,key)
      const result=this.saveSnapshotLegacy(input, () => {
        if(input.storeName==='shopsys-data' && input.projectTaskProgressCommand!==undefined){
          // مسار الأمر الصريح (المرحلة 3.3): مدخلات محددة وجلسة متحقق منها في
          // الخادم، لا اكتشاف فرق لقطة. أي فشل يلغي نشر اللقطة مع التغييرات.
          const explicit=normalizeProjectTaskProgressCommand(input.projectTaskProgressCommand)
          // الجلسة المتحقق منها تُبنى من لقطة البيانات المتحقق منها (المستخدمون
          // والجلسات جزء من حالة البيانات)، لا من لقطة التطبيق ولا من الحمولة المرسلة.
          const dataPayload=verified.snapshots[1].payloadJson
          if(dataPayload===null)throw new Error('لقطة البيانات المتحقق منها مفقودة — تُرفض عملية المهمة')
          applyProjectTaskProgressExplicit(this.db,explicit,buildVerifiedTaskProgressSession(dataPayload,verified.snapshots[0].payloadJson))
          return
        }
        if(input.storeName==='shopsys-data' && input.dailyWorkRecordCommand!==undefined){
          // مسار الأمر الصريح (المرحلة 3.4): مدخلات محددة وجلسة متحقق منها في
          // الخادم. أي فشل يلغي نشر اللقطة مع التغييرات.
          const explicit=normalizeDailyWorkRecordCommand(input.dailyWorkRecordCommand)
          const dataPayload=verified.snapshots[1].payloadJson
          if(dataPayload===null)throw new Error('لقطة البيانات المتحقق منها مفقودة — تُرفض عملية سجل العمل اليومي')
          applyDailyWorkRecordExplicit(this.db,explicit,buildVerifiedTaskProgressSession(dataPayload,verified.snapshots[0].payloadJson))
          return
        }
        if(input.storeName==='shopsys-data' && input.dailyWorkUpdateCommand!==undefined){
          // مسار الأمر الصريح (المرحلة 3.5): تعديل سجل عمل يومي داخل المعاملة.
          // أي فشل يلغي نشر اللقطة مع التغييرات.
          const explicit=normalizeDailyWorkUpdateCommand(input.dailyWorkUpdateCommand)
          const dataPayload=verified.snapshots[1].payloadJson
          if(dataPayload===null)throw new Error('لقطة البيانات المتحقق منها مفقودة — تُرفض عملية تعديل سجل العمل اليومي')
          applyDailyWorkUpdateExplicit(this.db,explicit,buildVerifiedTaskProgressSession(dataPayload,verified.snapshots[0].payloadJson))
          return
        }
        if(input.storeName==='shopsys-data' && input.dailyWorkSettleCommand!==undefined){
          // مسار الأمر الصريح (المرحلة 3.5): تسوية أجور عامل داخل المعاملة.
          // أي فشل يلغي نشر اللقطة مع التغييرات.
          const explicit=normalizeDailyWorkSettleCommand(input.dailyWorkSettleCommand)
          const dataPayload=verified.snapshots[1].payloadJson
          if(dataPayload===null)throw new Error('لقطة البيانات المتحقق منها مفقودة — تُرفض عملية تسوية العمل اليومي')
          applyDailyWorkSettleExplicit(this.db,explicit,buildVerifiedTaskProgressSession(dataPayload,verified.snapshots[0].payloadJson))
          return
        }
        if(input.storeName==='shopsys-data' && input.boqAddCommand!==undefined){
          // مسار الأمر الصريح (المرحلة 3.6): إضافة بند كميات داخل المعاملة.
          // أي فشل يلغي نشر اللقطة مع التغييرات.
          const explicit=normalizeBoqAddCommand(input.boqAddCommand)
          const dataPayload=verified.snapshots[1].payloadJson
          if(dataPayload===null)throw new Error('لقطة البيانات المتحقق منها مفقودة — تُرفض عملية إضافة بند الكميات')
          applyBoqAddExplicit(this.db,explicit,buildVerifiedTaskProgressSession(dataPayload,verified.snapshots[0].payloadJson))
          return
        }
        if(input.storeName==='shopsys-data' && input.boqUpdateCommand!==undefined){
          // مسار الأمر الصريح (المرحلة 3.6): تعديل بند كميات داخل المعاملة.
          // أي فشل يلغي نشر اللقطة مع التغييرات.
          const explicit=normalizeBoqUpdateCommand(input.boqUpdateCommand)
          const dataPayload=verified.snapshots[1].payloadJson
          if(dataPayload===null)throw new Error('لقطة البيانات المتحقق منها مفقودة — تُرفض عملية تعديل بند الكميات')
          applyBoqUpdateExplicit(this.db,explicit,buildVerifiedTaskProgressSession(dataPayload,verified.snapshots[0].payloadJson))
          return
        }
        if(input.storeName==='shopsys-data' && input.bondIssueCommand!==undefined){
          // مسار الأمر الصريح (المرحلة 3.7): إصدار خطاب ضمان داخل المعاملة.
          // أي فشل يلغي نشر اللقطة مع التغييرات.
          const explicit=normalizeBondIssueCommand(input.bondIssueCommand)
          const dataPayload=verified.snapshots[1].payloadJson
          if(dataPayload===null)throw new Error('لقطة البيانات المتحقق منها مفقودة — تُرفض عملية إصدار خطاب الضمان')
          applyBondIssueExplicit(this.db,explicit,buildVerifiedTaskProgressSession(dataPayload,verified.snapshots[0].payloadJson))
          return
        }
        if(input.storeName==='shopsys-data' && input.bondUpdateCommand!==undefined){
          // مسار الأمر الصريح (المرحلة 3.7): تعديل خطاب ضمان نشط داخل المعاملة.
          // أي فشل يلغي نشر اللقطة مع التغييرات.
          const explicit=normalizeBondUpdateCommand(input.bondUpdateCommand)
          const dataPayload=verified.snapshots[1].payloadJson
          if(dataPayload===null)throw new Error('لقطة البيانات المتحقق منها مفقودة — تُرفض عملية تعديل خطاب الضمان')
          applyBondUpdateExplicit(this.db,explicit,buildVerifiedTaskProgressSession(dataPayload,verified.snapshots[0].payloadJson))
          return
        }
        if(input.storeName==='shopsys-data' && input.bondSettleCommand!==undefined){
          // مسار الأمر الصريح (المرحلة 3.7): تسوية خطاب ضمان داخل المعاملة.
          // أي فشل يلغي نشر اللقطة مع التغييرات.
          const explicit=normalizeBondSettleCommand(input.bondSettleCommand)
          const dataPayload=verified.snapshots[1].payloadJson
          if(dataPayload===null)throw new Error('لقطة البيانات المتحقق منها مفقودة — تُرفض عملية تسوية خطاب الضمان')
          applyBondSettleExplicit(this.db,explicit,buildVerifiedTaskProgressSession(dataPayload,verified.snapshots[0].payloadJson))
          return
        }
        const stored=this.getSnapshotLegacy('shopsys-data')
        // Compare plaintext only in memory; the snapshot itself remains exactly as
        // supplied. Invalid or unavailable keys fall through to the conservative
        // refresh path, which fails closed with its normal diagnostic.
        let candidate=input.payloadJson
        if(candidate.startsWith('enc:')){
          try { candidate=key ? decryptSnapshot(candidate,key) : '' } catch { candidate='' }
        }
        const command=input.storeName==='shopsys-data' && stored.payloadJson!==null && !(input.auditEvents?.length || input.journalEntries?.length)
          ? detectProjectTaskProgressCommand(verified.roots['shopsys-data'],candidate) : null
        if(!command || !applyProjectTaskProgressCommand(this.db,command,verified.snapshots[0].revision,verified.snapshots[1].revision))refreshUnifiedDomain(this.db,verified.roots,key,[input])
      })
      if(!result.replayed){
        if(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='domain_snapshot_tombstones'").get())this.db.prepare('DELETE FROM domain_snapshot_tombstones WHERE store_name=?').run(input.storeName)
        this.finalizeUnifiedDomainRevisions()
      }
      this.getVerifiedUnifiedSnapshotPair(key)
      return result
    }).immediate()
  }

  /** نسخة ذرية تجريبية للقطتين، تعيد تحديث صفوف المجال مرة واحدة. */
  saveSnapshotPairWithUnifiedDomain(input: { idempotencyKey:string; snapshots:readonly SaveSnapshotInput[] },key?:Buffer): { results:{storeName:string;revision:number;updatedAt:string}[];replayed:boolean } {
    this.assertLifecycleWritable()
    return this.db.transaction(()=>{
      const verified=readVerifiedUnifiedState(this.db,key)
      const result=this.saveSnapshotPairLegacy(input, verified.snapshots, () => refreshUnifiedDomain(this.db,verified.roots,key,input.snapshots))
      if(!result.replayed){
        if(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='domain_snapshot_tombstones'").get())this.db.exec('DELETE FROM domain_snapshot_tombstones')
        this.finalizeUnifiedDomainRevisions()
      }
      this.getVerifiedUnifiedSnapshotPair(key)
      return result
    }).immediate()
  }

  /** تؤكد مراجعات الصفوف المحضّرة بعد نشر اللقطات، داخل المعاملة نفسها. */
  private finalizeUnifiedDomainRevisions(): void {
    const rows=this.db.prepare("SELECT store_name,revision FROM snapshots WHERE store_name IN ('shopsys-app','shopsys-data') ORDER BY store_name").all() as {store_name:string;revision:number}[]
    if(rows.length!==2||rows[0].store_name!=='shopsys-app'||rows[1].store_name!=='shopsys-data')throw new Error('لقطتا المجال غير متاحتين بعد الحفظ')
    const result=this.db.prepare('UPDATE domain_migration_info SET stale=0 WHERE id=1 AND app_revision=? AND data_revision=?').run(rows[0].revision,rows[1].revision)
    if(result.changes!==1)throw new Error('مراجعات صفوف المجال المحضّرة لا تطابق اللقطات')
  }

  /** يحجب اللقطة المحذوفة ويحفظ محتواها التاريخي في شجرة المجال. */
  deleteSnapshotWithUnifiedDomain(input:{storeName:string;expectedRevision:number},key?:Buffer):{revision:number;updatedAt:string} {
    this.assertLifecycleWritable()
    if(input.storeName!=='shopsys-data' && input.storeName!=='shopsys-app')throw new Error('مخزن غير مدعوم في حذف المجال')
    return this.db.transaction(()=>{
      this.getVerifiedUnifiedSnapshotPair(key)
      const result=this.deleteSnapshotLegacy(input)
      this.db.exec("CREATE TABLE IF NOT EXISTS domain_snapshot_tombstones (store_name TEXT PRIMARY KEY CHECK(store_name IN ('shopsys-app','shopsys-data')), revision INTEGER NOT NULL) STRICT")
      this.db.prepare('INSERT INTO domain_snapshot_tombstones(store_name,revision) VALUES(?,?) ON CONFLICT(store_name) DO UPDATE SET revision=excluded.revision').run(input.storeName,result.revision)
      const column=input.storeName==='shopsys-app'?'app_revision':'data_revision'
      const changed=this.db.prepare(`UPDATE domain_migration_info SET ${column}=?,stale=0 WHERE id=1`).run(result.revision)
      if(changed.changes!==1)throw new Error('دليل مراجعة المجال مفقود')
      this.getVerifiedUnifiedSnapshotPair(key)
      return result
    }).immediate()
  }

  /* ── meta ── */
  setMeta(key: string, value: string): void {
    if (key === 'schema_version' || key === 'unified_runtime_mode' || key === 'unified_rollback_roots_digest' || key === 'unified_rollback_sql_evidence') throw new Error('تغيير وضع المجال وأدلة الرجوع يتطلب مسار الصيانة المحجوز')
    // امسك حجز الكاتب قبل فحص الوضع، حتى لا يُفعَّل المجال من اتصال آخر
    // بين الفحص وكتابة المؤشر. عند الاستدعاء من معاملة الحفظ هذا savepoint.
    this.db.transaction(() => {
      this.assertLifecycleWritable()
      this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
    }).immediate()
  }

  getMeta(key: string): string | null {
    return readMeta(this.db, key)
  }

  /** تحذير فقط: لا يعني أن اللقطة أو النسخ الاحتياطية تالفة. */
  hasDeferredCollectionMirrors(): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM meta WHERE key GLOB 'collection_mirrors_deferred:*' AND value = '1' LIMIT 1").get())
  }

  /* ── عقد الجسر: اللقطات ── */
  getSnapshot(storeName: string): SnapshotDto {
    if(this.unifiedRuntime && (storeName==='shopsys-app'||storeName==='shopsys-data')) {
      const snapshots=this.getVerifiedUnifiedSnapshotPair(this.unifiedRuntime.key)
      return snapshots[storeName==='shopsys-app'?0:1]
    }
    return this.getSnapshotLegacy(storeName)
  }

  private getSnapshotLegacy(storeName: string): SnapshotDto {
    const row = this.db.prepare('SELECT revision, payload_json, updated_at FROM snapshots WHERE store_name = ?').get(storeName) as
      | { revision: number; payload_json: string | null; updated_at: string }
      | undefined
    if (!row) return { storeName, revision: 0, payloadJson: null, updatedAt: null }
    return { storeName, revision: row.revision, payloadJson: row.payload_json, updatedAt: row.updated_at }
  }

  saveSnapshot(input: SaveSnapshotInput): { revision: number; updatedAt: string; replayed?: boolean } {
    this.assertLifecycleWritable()
    if(this.unifiedRuntime)return this.saveSnapshotWithUnifiedDomain(input,this.unifiedRuntime.key)
    return this.saveSnapshotLegacy(input)
  }

  private saveSnapshotLegacy(input: SaveSnapshotInput, beforeSnapshotWrite?: () => void): { revision: number; updatedAt: string; replayed?: boolean } {
    const updated = nowIso()
    const write = this.db.transaction(() => {
      this.assertLifecycleWritable()
      const row = this.db.prepare('SELECT revision, payload_json, idempotency_key, updated_at FROM snapshots WHERE store_name = ?').get(input.storeName) as
        | { revision: number; payload_json: string | null; idempotency_key: string | null; updated_at: string }
        | undefined
      // الإيصال يربط إعادة المحاولة بالقيد والتدقيق أيضاً، لا بالحمولة وحدها.
      // لا يُخزّن سوى آخر إيصال لكل متجر ولا يُعد هذا سجلاً دائماً للطلبات.
      const requestHash = input.idempotencyKey ? createHash('sha256').update(JSON.stringify([input.storeName, input.expectedRevision, input.payloadJson, input.auditEvents ?? [], input.journalEntries ?? []])).digest('hex') : null
      if (row && input.idempotencyKey && row.idempotency_key === input.idempotencyKey) {
        if (row.payload_json !== input.payloadJson || input.expectedRevision !== row.revision - 1) throw new Error('مفتاح إعادة محاولة الحفظ لا يطابق الحمولة أو المراجعة — راجع البيانات قبل المتابعة')
        const receipt = this.db.prepare('SELECT idempotency_key, revision, request_hash FROM snapshot_save_receipts WHERE store_name = ?').get(input.storeName) as { idempotency_key: string; revision: number; request_hash: string } | undefined
        if (!receipt || receipt.idempotency_key !== input.idempotencyKey || receipt.revision !== row.revision || receipt.request_hash !== requestHash) throw new Error('لا يمكن تأكيد أدلة إعادة محاولة الحفظ — راجع اللقطة والدفتر قبل المتابعة')
        return { revision: row.revision, updatedAt: row.updated_at, replayed: true }
      }

      let nextRevision: number
      if (!row) {
        if (input.expectedRevision !== 0) throw new Error(`تعارض كتابة: المتجر ${input.storeName} غير موجود والتوقع ${input.expectedRevision} ≠ 0`)
        nextRevision = 1
      } else if (row.revision === input.expectedRevision) {
        nextRevision = row.revision + 1
      } else {
        throw new Error(`تعارض كتابة على ${input.storeName}: المتوقع ${input.expectedRevision} والموجود ${row.revision} — أعد الفتح ثم أعد المحاولة`)
      }
      beforeSnapshotWrite?.()
      if (!row) {
        this.db.prepare(
          'INSERT INTO snapshots (store_name, revision, payload_json, idempotency_key, origin_device, origin_branch, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(input.storeName, nextRevision, input.payloadJson, input.idempotencyKey ?? null, this.deviceId, this.branchCode, updated)
      } else {
        this.db.prepare(
          'UPDATE snapshots SET revision = ?, payload_json = ?, idempotency_key = ?, origin_device = ?, origin_branch = ?, updated_at = ? WHERE store_name = ?',
        ).run(nextRevision, input.payloadJson, input.idempotencyKey ?? null, this.deviceId, this.branchCode, updated, input.storeName)
      }

      for (const event of input.auditEvents ?? []) {
        this.db.prepare(
          `INSERT INTO audit_log (id, at, user, kind, title, ref_key, origin_device, origin_branch, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET at=excluded.at, user=excluded.user, kind=excluded.kind, title=excluded.title, ref_key=excluded.ref_key, updated_at=excluded.updated_at`,
        ).run(event.id, event.at, event.user, event.kind, event.title, event.refKey ?? null, this.deviceId, this.branchCode, updated)
      }

      // القيود المحفوظة قبل إضافة حقول الطرف والفرع المقابل قد تكون بلا هذه
      // الحقول في SQL رغم وجودها في اللقطة. نسمح بعلامة العكس فقط بعد إثبات
      // أن التفاصيل الجديدة تطابق اللقطة القديمة، دون تعديل الأسطر التاريخية.
      const priorLinesMatch = (entry: JournalEntryDto): boolean => {
        const state = persistedState(row?.payload_json ?? null)
        const entries = Array.isArray(state?.journal) ? state.journal : []
        const matches = entries.filter((value: unknown) => value && typeof value === 'object' && (value as { id?: unknown }).id === entry.id)
        if (matches.length !== 1) return false
        const previous = matches[0] as { lines?: unknown }
        if (!Array.isArray(previous.lines)) return false
        const projected = previous.lines.map((line: unknown) => {
          const value = line && typeof line === 'object' ? line as Record<string, unknown> : {}
          return {
            accountCode: typeof value.accountCode === 'string' ? value.accountCode : '',
            debit: typeof value.debit === 'number' ? value.debit : 0,
            credit: typeof value.credit === 'number' ? value.credit : 0,
            ...(typeof value.note === 'string' ? { note: value.note } : {}),
            ...(typeof value.costCenterId === 'number' || value.costCenterId === null ? { costCenterId: value.costCenterId } : {}),
            ...(value.partyKind === 'customer' || value.partyKind === 'supplier' || value.partyKind === null ? { partyKind: value.partyKind } : {}),
            ...(typeof value.partyId === 'number' || value.partyId === null ? { partyId: value.partyId } : {}),
            ...(typeof value.relatedBranchId === 'number' || value.relatedBranchId === null ? { relatedBranchId: value.relatedBranchId } : {}),
          }
        })
        return JSON.stringify(projected) === JSON.stringify(entry.lines)
      }
      const journalLinesMatch = (stored: string, entry: JournalEntryDto): boolean => {
        if (stored === JSON.stringify(entry.lines)) return true
        if (!priorLinesMatch(entry)) return false
        const legacy = entry.lines.map(({ partyKind: _partyKind, partyId: _partyId, relatedBranchId: _relatedBranchId, ...line }) => line)
        return stored === JSON.stringify(legacy)
      }
      for (const entry of input.journalEntries ?? []) {
        const existing = this.db.prepare('SELECT entry_number, date, description, source_type, source_id, lines_json, created_by, created_at, reversed_by_entry_id, reverses_entry_id FROM journal WHERE id = ?').get(entry.id) as
          | { entry_number: number; date: string; description: string; source_type: string; source_id: number | null; lines_json: string; created_by: string; created_at: string; reversed_by_entry_id: number | null; reverses_entry_id: number | null }
          | undefined
        if (existing && (existing.entry_number !== entry.entryNumber || existing.date !== entry.date || existing.description !== entry.description || existing.source_type !== entry.sourceType || existing.source_id !== entry.sourceId || !journalLinesMatch(existing.lines_json, entry) || existing.created_by !== entry.createdBy || existing.created_at !== entry.createdAt || existing.reverses_entry_id !== entry.reversesEntryId || (existing.reversed_by_entry_id != null && existing.reversed_by_entry_id !== entry.reversedByEntryId))) {
          throw new Error(`القيد #${entry.id} في جدول SQLite لا يطابق هوية القيد أو علامة عكسه — راجع الدفتر`)
        }
        if (existing) assertJournalLineProjectionCurrent(this.db, entry.id, existing.lines_json)
        this.db.prepare(
          `INSERT INTO journal (id, entry_number, date, description, source_type, source_id, lines_json, created_by, created_at, reversed_by_entry_id, reverses_entry_id, origin_device, origin_branch, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET reversed_by_entry_id=excluded.reversed_by_entry_id, updated_at=excluded.updated_at`,
        ).run(entry.id, entry.entryNumber, entry.date, entry.description, entry.sourceType, entry.sourceId, JSON.stringify(entry.lines), entry.createdBy, entry.createdAt, entry.reversedByEntryId, entry.reversesEntryId, this.deviceId, this.branchCode, updated)
        if (!existing) {
          const source = JSON.stringify(entry.lines)
          projectJournalEntryLines(this.db, entry.id, source)
          assertJournalLineProjectionCurrent(this.db, entry.id, source)
        }
      }

      // جداول c_* مشتركة بالاسم بين المخازن، لذا لا يجوز لأحد المخازن وسم
      // صفوف مخزن آخر أو استبدالها. نفحص القديم والجديد داخل معاملة الحفظ.
      const provenOwnership = this.assertNoCollectionOwnershipConflict(input.storeName, row?.payload_json ?? null, input.payloadJson)
      const pendingKey = `collection_mirrors_deferred:${input.storeName}`
      const deferredMirror = this.hasDeferredCollectionMirrors()
      if (!provenOwnership || deferredMirror) {
        // لا نخمن ملكية صفوف c_* عندما تكون لقطة قديمة أو لقطة مخزن آخر
        // غير مقروءة. اللقطة والأدلة تُحفظ، وتبقى المرايا بلا تغيير حتى
        // إعادة بناء مُراجَعة لاحقاً؛ أي تأجيل يمنع تحديث كل المرايا لأن
        // أسماء مجموعات اللقطة المجهولة السابقة لا يمكن نسبتها لمخزن بعينه.
        this.setMeta(pendingKey, '1')
      } else {
        this.syncCollections(row?.payload_json ?? null, input.payloadJson, updated)
      }
      if (input.idempotencyKey && requestHash) {
        this.db.prepare(`INSERT INTO snapshot_save_receipts (store_name, idempotency_key, revision, request_hash)
          VALUES (?, ?, ?, ?) ON CONFLICT(store_name) DO UPDATE SET idempotency_key=excluded.idempotency_key, revision=excluded.revision, request_hash=excluded.request_hash`)
          .run(input.storeName, input.idempotencyKey, nextRevision, requestHash)
      } else {
        this.db.prepare('DELETE FROM snapshot_save_receipts WHERE store_name = ?').run(input.storeName)
      }
      return { revision: nextRevision, updatedAt: updated }
    })
    const result = write()
    if ('replayed' in result && result.replayed) return result
    return result
  }

  /** قراءة متسقة للمراجعتين من اتصال SQLite نفسه؛ لا تُزامن النوافذ الحية. */
  getSnapshotPair(): readonly [SnapshotDto, SnapshotDto] {
    if(this.unifiedRuntime)return this.getVerifiedUnifiedSnapshotPair(this.unifiedRuntime.key)
    const read = this.db.transaction((): [SnapshotDto, SnapshotDto] => [this.getSnapshot('shopsys-app'), this.getSnapshot('shopsys-data')])
    return read()
  }

  /**
   * نواة تجريبية لحفظ الإعدادات والبيانات معاً في معاملة SQLite واحدة.
   * غير موصولة بالواجهة أو IPC: لا تحل حراسة الفترات أو الاستعادة أو مزامنة
   * النوافذ. على المستدعي تدقيق اللقطتين وأدلة اليومية قبل استخدامها مستقبلاً.
   * مفتاح الدفعة يحفظ إيصالاً داخل المعاملة، فلا تعيد محاولة رد مفقود كتابتها.
   */
  saveSnapshotPair(input: { idempotencyKey: string; snapshots: readonly SaveSnapshotInput[] }): { results: { storeName: string; revision: number; updatedAt: string }[]; replayed: boolean } {
    this.assertLifecycleWritable()
    if(this.unifiedRuntime)return this.saveSnapshotPairWithUnifiedDomain(input,this.unifiedRuntime.key)
    return this.saveSnapshotPairLegacy(input)
  }

  /** مسار تجريبي داخلي: يفك اللقطات السابقة في الذاكرة فقط لتحديد ملكية المجموعات.
   * لا يثبت التاريخ أو الصلاحية أو وجود نسخ؛ يجب استدعاؤه داخل حجز الاستعادة المتحقق. */
  saveRestorePairWithLegacyKey(input: { idempotencyKey: string; snapshots: readonly SaveSnapshotInput[] }, key: Buffer): { results: { storeName: string; revision: number; updatedAt: string }[]; replayed: boolean } {
    this.assertLifecycleWritable()
    if (this.unifiedRuntime) return this.saveSnapshotPairWithUnifiedDomain(input, this.unifiedRuntime.key ?? key)
    return this.db.transaction(() => {
      const previous = this.getSnapshotPair().map(row => {
        if (!row.payloadJson?.startsWith('enc:')) return row as VerifiedDomainSnapshot
        if (key.length !== 32) throw new Error('مفتاح اللقطة القديمة غير متاح — لم تبدأ الاستعادة')
        let payloadJson: string
        try { payloadJson = decryptSnapshot(row.payloadJson, key) }
        catch { throw new Error('تعذّر فك اللقطة القديمة — لم تبدأ الاستعادة') }
        return { ...row, payloadJson } as VerifiedDomainSnapshot
      })
      return this.saveSnapshotPairLegacy(input, previous)
    }).immediate()
  }

  private saveSnapshotPairLegacy(input: { idempotencyKey: string; snapshots: readonly SaveSnapshotInput[] }, verifiedPrevious?: readonly VerifiedDomainSnapshot[], beforeSnapshotWrites?: () => void): { results: { storeName: string; revision: number; updatedAt: string }[]; replayed: boolean } {
    if (!input || typeof input.idempotencyKey !== 'string' || !/^[A-Za-z0-9_:-]{8,128}$/.test(input.idempotencyKey) || !Array.isArray(input.snapshots) || input.snapshots.length !== 2) throw new Error('طلب معاملة اللقطتين غير صالح')
    const snapshots = [...input.snapshots].sort((a, b) => String(a?.storeName).localeCompare(String(b?.storeName)))
    if (snapshots[0]?.storeName !== 'shopsys-app' || snapshots[1]?.storeName !== 'shopsys-data') throw new Error('معاملة اللقطتين تتطلب مخزن الإعدادات ومخزن البيانات مرة واحدة')
    for (const snapshot of snapshots) {
      if (!Number.isSafeInteger(snapshot.expectedRevision) || snapshot.expectedRevision < 0 || typeof snapshot.payloadJson !== 'string' || snapshot.idempotencyKey != null) throw new Error('مراجعة اللقطة أو حمولتها غير صالحة لمعاملة اللقطتين')
      pairSnapshotState(snapshot.payloadJson)
    }
    if ((snapshots[0].journalEntries?.length ?? 0) || (snapshots[0].auditEvents?.length ?? 0)) throw new Error('الأدلة الدفترية تخص مخزن البيانات لا الإعدادات')
    const digest = createHash('sha256').update(JSON.stringify(snapshots)).digest('hex')
    const transaction = this.db.transaction(() => {
      this.assertLifecycleWritable()
      this.db.exec('CREATE TABLE IF NOT EXISTS snapshot_pair_receipts (idempotency_key TEXT PRIMARY KEY, request_hash TEXT NOT NULL, result_json TEXT NOT NULL)')
      const receipt = this.db.prepare('SELECT request_hash, result_json FROM snapshot_pair_receipts WHERE idempotency_key = ?').get(input.idempotencyKey) as { request_hash: string; result_json: string } | undefined
      if (receipt) {
        if (receipt.request_hash !== digest) throw new Error('مفتاح معاملة اللقطتين لا يطابق الطلب السابق')
        let results: unknown
        try { results = JSON.parse(receipt.result_json) as unknown } catch { throw new Error('إيصال معاملة اللقطتين غير صالح — راجع البيانات') }
        if (!Array.isArray(results) || results.length !== snapshots.length) throw new Error('إيصال معاملة اللقطتين غير صالح — راجع البيانات')
        for (const [index, snapshot] of snapshots.entries()) {
          const result: unknown = results[index]
          if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('إيصال معاملة اللقطتين غير صالح — راجع البيانات')
          const saved = result as Record<string, unknown>
          if (saved.storeName !== snapshot.storeName || saved.revision !== snapshot.expectedRevision + 1 || typeof saved.updatedAt !== 'string') throw new Error('إيصال معاملة اللقطتين غير صالح — راجع البيانات')
          const current = this.getSnapshotLegacy(snapshot.storeName)
          if (current.revision !== saved.revision || current.payloadJson !== snapshot.payloadJson || current.updatedAt !== saved.updatedAt) throw new Error('تعارض إعادة معاملة اللقطتين: تغيرت إحدى اللقطتين بعد الحفظ — راجع البيانات')
        }
        return { results: results as { storeName: string; revision: number; updatedAt: string }[], replayed: true }
      }
      // الجداول لا تحمل اسم المخزن: مجموعة تختفي من إحدى اللقطتين قد توسم
      // صفوف الأخرى كمحذوفة. افحص القديم والجديد للطرفين داخل المعاملة.
      const collections = snapshots.map(snapshot => {
        const original = this.getSnapshotLegacy(snapshot.storeName)
        const verified = verifiedPrevious?.find(row => row.storeName === snapshot.storeName)
        if (verifiedPrevious && (!verified || verified.revision !== original.revision)) throw new Error('مراجعة اللقطة المتحققة تغيرت قبل حفظ الدفعة')
        // الجذر فُك وطُوبق مع المجال داخل المعاملة؛ لا نستبدل اللقطة القديمة أثناء الفحص.
        const previous = verified ? verified.payloadJson : original.payloadJson
        let oldState: Record<string, unknown>
        try { oldState = previous == null ? {} : pairSnapshotState(previous) } catch { throw new Error('اللقطة المحلية القديمة غير قابلة للفحص — راجع البيانات') }
        const nextState = pairSnapshotState(snapshot.payloadJson)
        return new Set([...Object.keys(oldState).filter(key => Array.isArray(oldState[key])), ...Object.keys(nextState).filter(key => Array.isArray(nextState[key]))])
      })
      if ([...collections[0]].some(key => collections[1].has(key))) throw new Error('مجموعات اللقطتين متداخلة في جداول SQLite — راجع التصميم قبل الحفظ')
      beforeSnapshotWrites?.()
      const results = snapshots.map(snapshot => ({ storeName: snapshot.storeName, ...this.saveSnapshotLegacy(snapshot) }))
      this.db.prepare('INSERT INTO snapshot_pair_receipts (idempotency_key, request_hash, result_json) VALUES (?, ?, ?)').run(input.idempotencyKey, digest, JSON.stringify(results))
      return { results, replayed: false }
    })
    return transaction()
  }

  /** إبطال اللقطة (إعادة تعيين المتجر) — الأثر في journal/audit/المجموعات باقٍ */
  deleteSnapshot(input: { storeName: string; expectedRevision: number }): { revision: number; updatedAt: string } {
    this.assertLifecycleWritable()
    if(this.unifiedRuntime)return this.deleteSnapshotWithUnifiedDomain(input,this.unifiedRuntime.key)
    return this.deleteSnapshotLegacy(input)
  }

  private deleteSnapshotLegacy(input: { storeName: string; expectedRevision: number }): { revision: number; updatedAt: string } {
    const updated = nowIso()
    return this.db.transaction(() => {
      this.assertLifecycleWritable()
      const result = this.db
        .prepare('UPDATE snapshots SET revision = revision + 1, payload_json = NULL, idempotency_key = NULL, updated_at = ? WHERE store_name = ? AND revision = ?')
        .run(updated, input.storeName, input.expectedRevision)
      if (result.changes === 0) throw new Error(`تعارض حذف على ${input.storeName}: المراجعة ${input.expectedRevision} غير موجودة`)
      this.db.prepare('DELETE FROM snapshot_save_receipts WHERE store_name = ?').run(input.storeName)
      const row = this.db.prepare('SELECT revision FROM snapshots WHERE store_name = ?').get(input.storeName) as { revision: number }
      return { revision: row.revision, updatedAt: updated }
    })()
  }

  /** لا يُصلح التداخل التاريخي تلقائياً؛ يوقف التغيير قبل تلف المرآة. */
  private assertNoCollectionOwnershipConflict(storeName: string, oldPayload: string | null, newPayload: string): boolean {
    const readable = (text: string | null): Record<string, unknown> | null => {
      if (text === null) return null
      try { return pairSnapshotState(text) } catch { return null }
    }
    const oldState = readable(oldPayload), newState = readable(newPayload)
    // لا نعرف المجموعات المحذوفة من لقطة قديمة غير قابلة للقراءة، أو ما
    // تحتويه الحمولة الجديدة؛ تُؤجّل المرايا ولا تُحجب اللقطة نفسها.
    if ((oldPayload !== null && !oldState) || !newState) return false
    const names = new Set([...Object.keys(oldState ?? {}).filter(name => Array.isArray(oldState?.[name])), ...Object.keys(newState).filter(name => Array.isArray(newState[name]))])
    if (!names.size) return true
    const otherRows = this.db.prepare('SELECT store_name, payload_json FROM snapshots WHERE store_name <> ? AND payload_json IS NOT NULL').all(storeName) as { store_name: string; payload_json: string }[]
    let unknownPeer = false
    for (const other of otherRows) {
      const state = readable(other.payload_json)
      if (!state) { unknownPeer = true; continue }
      for (const [name, value] of Object.entries(state)) {
        if (Array.isArray(value) && names.has(name)) throw new Error(`تعارض ملكية مجموعة SQLite «${name}» بين مخزنين — لم يُحفظ التغيير، راجع البيانات`)
      }
    }
    return !unknownPeer
  }

  /* ── الكتابة الانتقائية: فرق المجموعات → جدول لكل مجموعة ── */
  private syncCollections(oldPayloadJson: string | null, newPayloadJson: string, updated: string): void {
    const oldState = persistedState(oldPayloadJson)
    const newState = persistedState(newPayloadJson)
    if (!newState) return
    const seen = new Set<string>()
    for (const [name, value] of Object.entries(newState)) {
      if (!Array.isArray(value)) continue
      seen.add(name)
      this.syncCollection(name, value, oldState?.[name] as unknown[] | undefined, updated)
    }
    if (oldState) {
      /* مجموعة اختفت من الحالة كلياً — تُوسم محذوفة كلها (لا حذف فيزيائي) */
      for (const [name, value] of Object.entries(oldState)) {
        if (!Array.isArray(value) || seen.has(name)) continue
        this.db.prepare(`UPDATE "${collectionTable(name)}" SET deleted_at = ?, updated_at = ? WHERE deleted_at IS NULL`).run(updated, updated)
      }
    }
  }

  private syncCollection(name: string, newArr: readonly unknown[], oldArr: readonly unknown[] | undefined, updated: string): void {
    const table = collectionTable(name)
    this.db.exec(COLLECTION_TABLE_SQL(table))

    /* المفتاح: id العدد إن وُجد، وإلا موضع الصف — والقديم يُقرأ من الجدول نفسه.
     * تُقرأ الصفوف المحذوفة ناعماً أيضاً: إعادة إدخال نفس المفتاح تستأنف صفه
     * الأصلي (هوية Snowflake نفسها) بدل استنساخ صف جديد يراكم القبور. */
    const rowKey = (payloadId: number | null, seq: number) => (payloadId != null ? `id:${payloadId}` : `pos:${seq}`)
    const existing = this.db.prepare(`SELECT snowflake_id, payload_id, payload_json, seq, deleted_at FROM "${table}"`).all() as
      { snowflake_id: number; payload_id: number | null; payload_json: string; seq: number; deleted_at: string | null }[]
    const oldJsonByKey = new Map<string, string>()
    const snowflakeByKey = new Map<string, number>()
    const seqByKey = new Map<string, number>()
    const deadKeys = new Set<string>()
    for (const row of existing) {
      const key = rowKey(row.payload_id, row.seq)
      oldJsonByKey.set(key, row.payload_json)
      snowflakeByKey.set(key, row.snowflake_id)
      seqByKey.set(key, row.seq)
      if (rowIsDead(row)) deadKeys.add(key)
    }

    const upsert = this.db.prepare(
      `INSERT INTO "${table}" (snowflake_id, payload_id, payload_json, origin_device, origin_branch, updated_at, seq)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(snowflake_id) DO UPDATE SET payload_json=excluded.payload_json, seq=excluded.seq, updated_at=excluded.updated_at, deleted_at=NULL`,
    )
    const tombstone = this.db.prepare(`UPDATE "${table}" SET deleted_at = ?, updated_at = ? WHERE snowflake_id = ? AND deleted_at IS NULL`)
    const docNumber = this.db.prepare('INSERT OR IGNORE INTO doc_numbers (branch, doc_type, number, origin_device, created_at) VALUES (?, ?, ?, ?, ?)')

    const liveKeys = new Set<string>()
    let seq = 0
    for (const item of newArr) {
      const json = JSON.stringify(item) ?? 'null'
      const payloadId = item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'number' ? (item as { id: number }).id : null
      const key = rowKey(payloadId, seq)
      liveKeys.add(key)
      const previous = oldJsonByKey.get(key)
      /* الحمولة نفسها وصف حيّ — لم يتغير شيء؛ لكنه إن كان محذوفاً ناعماً
       * فيُستأنف (إعادة إدخال نفس المفتاح ليست تغييراً بل عودة). */
      if (previous === json && !deadKeys.has(key) && seqByKey.get(key) === seq) {
        seq += 1
        continue
      }
      const existingId = snowflakeByKey.get(key)
      if (existingId != null) {
        upsert.run(existingId, payloadId, json, this.deviceId, this.branchCode, updated, seq)
      } else {
        /* صف جديد: معرّف Snowflake فريد عالمياً (§3.4) */
        upsert.run(this.snowflake.next(), payloadId, json, this.deviceId, this.branchCode, updated, seq)
      }
      if (item && typeof item === 'object') {
        for (const field of DOC_NUMBER_FIELDS) {
          const num = (item as Record<string, unknown>)[field]
          if (typeof num === 'string' || typeof num === 'number') docNumber.run(this.branchCode, `${name}.${field}`, String(num), this.deviceId, updated)
        }
      }
      seq += 1
    }
    for (const [key, snowflakeId] of snowflakeByKey) {
      if (!liveKeys.has(key)) tombstone.run(updated, updated, snowflakeId)
    }
    void oldArr
  }

  /* ── عقد الجسر: outbox (تُشغَّل في §103 — الآن تنفيذاً للعقد فقط) ── */
  enqueueOutbox(input: { id: string; aggregateType: string; aggregateId: string; eventType: string; payloadJson: string }): { created: boolean } {
    return this.db.transaction(() => {
      this.assertLifecycleWritable()
      const result = this.db
        .prepare('INSERT OR IGNORE INTO sync_outbox (id, aggregate_type, aggregate_id, event_type, payload_json, status, attempts, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)')
        .run(input.id, input.aggregateType, input.aggregateId, input.eventType, input.payloadJson, 'pending', nowIso())
      return { created: result.changes > 0 }
    }).immediate()
  }

  claimOutbox(input?: { now?: string; limit?: number }): OutboxEventDto[] {
    return this.db.transaction(() => {
      this.assertLifecycleWritable()
      const now = input?.now ?? nowIso()
      const limit = Math.max(1, Math.min(input?.limit ?? 50, 500))
      const rows = this.db
        .prepare(`SELECT id, aggregate_type, aggregate_id, event_type, payload_json, attempts, next_attempt_at, created_at FROM sync_outbox WHERE status = 'pending' AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY created_at LIMIT ?`)
        .all(now, limit) as {
        id: string; aggregate_type: string; aggregate_id: string; event_type: string; payload_json: string
        attempts: number; next_attempt_at: string | null; created_at: string
      }[]
      const claim = this.db.prepare("UPDATE sync_outbox SET status = 'sending' WHERE id = ? AND status = 'pending'")
      const out: OutboxEventDto[] = []
      for (const row of rows) {
        if (claim.run(row.id).changes === 0) continue
        out.push({
          id: row.id, aggregateType: row.aggregate_type, aggregateId: row.aggregate_id, eventType: row.event_type,
          payloadJson: row.payload_json, status: 'sending', attempts: row.attempts, nextAttemptAt: row.next_attempt_at,
          createdAt: row.created_at, sentAt: null,
        })
      }
      return out
    }).immediate()
  }

  completeOutbox(input: { id: string; status: 'sent' | 'failed'; nextAttemptAt?: string | null }): { updated: boolean } {
    return this.db.transaction(() => {
      this.assertLifecycleWritable()
      /* الفاشل يعود pending بجدولة إعادة محاولة (next_attempt_at) — لا يُرمى
       * الحدث أبداً؛ والمرسل يقفل sent بطابعه الزمني. */
      const result = this.db
        .prepare(`UPDATE sync_outbox SET
            status = CASE WHEN ? = 'sent' THEN 'sent' ELSE 'pending' END,
            attempts = attempts + 1,
            sent_at = CASE WHEN ? = 'sent' THEN ? ELSE sent_at END,
            next_attempt_at = CASE WHEN ? = 'sent' THEN NULL ELSE ? END
          WHERE id = ? AND status = 'sending'`)
        .run(input.status, input.status, nowIso(), input.status, input.nextAttemptAt ?? null, input.id)
      return { updated: result.changes > 0 }
    }).immediate()
  }
  /* ── عقد الجسر: السلامة والمخطط ── */
  integrityCheck(): { ok: boolean; message: string } {
    const result = this.db.pragma('integrity_check', { simple: true }) as unknown
    const message = String(result)
    return { ok: message === 'ok', message }
  }

  schemaVersion(): number {
    const value = readMeta(this.db, 'schema_version')
    const parsed = value ? Number(value) : 0
    return Number.isInteger(parsed) && parsed > 0 ? parsed : SCHEMA_VERSION
  }

  /* ── النسخ الاحتياطي: Backup API الرسمية — نسخة ساخنة متسقة بلا إيقاف ── */
  async backupTo(filename: string): Promise<string> {
    const dest = join(this.backupsDir, filename)
    mkdirSync(this.backupsDir, { recursive: true })
    await this.db.backup(dest)
    return dest
  }

  close(): void {
    this.db.close()
  }
}

/** ترحيلات المخطط — نسخة احتياطية إلزامية قبل كل ترحيل على قاعدة قائمة.
 * قائمة الترحيلات معلمة — رحلة user_journey_exe_update تحاكي وصول تحديث
 * بترحيل v2 جديد على قاعدة v1 قائمة وتفحص الترتيب: نسخة ← ترحيل ← فحص. */
/** يرفض المخطط المجهول قبل الترحيل؛ لا يحمي نسخ البرنامج القديمة المنشورة. */
export function assertCompatibleSchema(db: Database.Database, migrations: readonly { id: number }[] = COMPATIBLE_MIGRATIONS): void {
  const tableExists = (name: string) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
  const ids = migrations.map(migration => migration.id)
  if (!ids.length || ids.some((id, i) => !Number.isSafeInteger(id) || id <= 0 || (i > 0 && id <= ids[i - 1]))) throw new Error('قائمة ترحيلات المخطط غير صالحة — لم تُعدّل البيانات')
  const knownIds = new Set(ids), maxVersion = ids[ids.length - 1]
  const hasMigrations = tableExists('migrations'), hasMeta = tableExists('meta')
  if (!hasMigrations && (hasMeta || tableExists('snapshots'))) throw new Error('سجل ترحيلات القاعدة مفقود — لم تُعدّل البيانات؛ راجع النسخة الأصلية')
  // غياب جداولنا لا يثبت أن الملف جديد: قد تكون قاعدة برنامج آخر أو نسخة
  // متضررة. نفشل قبل تغيير journal_mode أو تشغيل مخططنا بلا نسخة قبلية.
  if (!hasMigrations) {
    const objects = db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1").get()
    const applicationId = db.pragma('application_id', { simple: true })
    const userVersion = db.pragma('user_version', { simple: true })
    if (objects || applicationId !== 0 || userVersion !== 0) throw new Error('ملف قاعدة البيانات يحتوي مخططاً أو هوية غير معروفة بلا سجل ترحيل — لم تُعدّل البيانات؛ راجع الملف الأصلي')
  }
  let applied = new Set<number>()
  if (hasMigrations) {
    const rows = db.prepare('SELECT id FROM migrations').all() as { id: number }[]
    if (!hasMeta || !rows.length || rows.some(row => !Number.isSafeInteger(row.id) || !knownIds.has(row.id))) throw new Error('مخطط قاعدة البيانات غير معروف لهذا الإصدار — لم تُعدّل البيانات؛ استخدم الإصدار المناسب ولا تستعد نسخة تلقائياً')
    applied = new Set(rows.map(row => row.id))
    let missing = false
    for (const id of ids) {
      if (!applied.has(id)) missing = true
      else if (missing) throw new Error('سجل ترحيلات القاعدة غير متسلسل — لم تُعدّل البيانات')
    }
  }
  if (migrations === COMPATIBLE_MIGRATIONS && hasMeta) {
    const marker = readMeta(db, 'unified_runtime_mode')
    const guard = hasMigrations ? db.prepare('SELECT name FROM migrations WHERE id=?').get(UNIFIED_GUARD_VERSION) as { name: string } | undefined : undefined
    const optionalGuard = hasMigrations ? db.prepare('SELECT name FROM migrations WHERE id=?').get(OPTIONAL_DOMAIN_GUARD_VERSION) as { name: string } | undefined : undefined
    const surveyGuard = hasMigrations ? db.prepare('SELECT name FROM migrations WHERE id=?').get(SURVEY_DOMAIN_GUARD_VERSION) as { name: string } | undefined : undefined
    const voucherGuard = hasMigrations ? db.prepare('SELECT name FROM migrations WHERE id=?').get(VOUCHER_DOMAIN_GUARD_VERSION) as { name: string } | undefined : undefined
    const taskGuard = hasMigrations ? db.prepare('SELECT name FROM migrations WHERE id=?').get(TASK_DOMAIN_GUARD_VERSION) as { name: string } | undefined : undefined
    const bondGuard = hasMigrations ? db.prepare('SELECT name FROM migrations WHERE id=?').get(BOND_DOMAIN_GUARD_VERSION) as { name: string } | undefined : undefined
    const optionalCount=optionalUnifiedDomainSql(db).length
    if (marker !== null && marker !== 'active') throw new Error('وضع المجال غير معروف — لم تُعدّل البيانات')
    if ((marker === 'active') !== !!guard || (guard && (guard.name !== 'حاجز توافق التشغيل الموحّد' || readMeta(db, 'schema_version') !== String(bondGuard ? BOND_DOMAIN_GUARD_VERSION : taskGuard ? TASK_DOMAIN_GUARD_VERSION : voucherGuard ? VOUCHER_DOMAIN_GUARD_VERSION : surveyGuard ? SURVEY_DOMAIN_GUARD_VERSION : optionalGuard ? OPTIONAL_DOMAIN_GUARD_VERSION : UNIFIED_GUARD_VERSION) || !tableExists('domain_migration_info'))) || (bondGuard && (bondGuard.name !== 'حاجز خطابات الضمان' || !taskGuard)) || (taskGuard && (taskGuard.name !== 'حاجز مهام المشروع' || !voucherGuard)) || (voucherGuard && (voucherGuard.name !== 'حاجز مجال السندات' || !surveyGuard)) || (surveyGuard && (surveyGuard.name !== 'حاجز مجال الحصر' || !optionalGuard)) || (optionalGuard ? optionalGuard.name !== 'حاجز مجالات اليومية والكميات' || !guard || optionalCount !== (bondGuard ? 6 : taskGuard ? 5 : voucherGuard ? 4 : surveyGuard ? 3 : 2) : optionalCount !== 0)) throw new Error('حاجز توافق مخطط قاعدة البيانات غير معروف — لم تُعدّل البيانات')
  }
  if (hasMeta) {
    const version = readMeta(db, 'schema_version')
    if (version !== null && (!/^[1-9]\d*$/.test(version) || !Number.isSafeInteger(Number(version)) || Number(version) > maxVersion)) throw new Error('إصدار مخطط قاعدة البيانات غير مدعوم — لم تُعدّل البيانات؛ استخدم الإصدار المناسب ولا تستعد نسخة تلقائياً')
    const latestApplied = ids.filter(id => applied.has(id)).at(-1)
    if (version !== null && latestApplied !== undefined && Number(version) !== latestApplied) throw new Error('إصدار المخطط لا يطابق سجل الترحيلات — لم تُعدّل البيانات')
  }
}

/**
 * مقارنة منطقية لكل جداول SQLite والمخطط، لا تعتمد على رقم الصف الفيزيائي
 * أو ترتيب النسخ. لا تُطبع القيم أو البصمات؛ فشل قراءة أي جدول يوقف الترحيل.
 * الترتيب يميّز نوع SQLite ويستعمل BINARY حتى لا تتغير النتيجة بسبب collation.
 */
function migrationBackupDigest(db: Database.Database): string {
  const hash = createHash('sha256')
  const add = (type: string, bytes: Buffer): void => {
    hash.update(type).update(String(bytes.length)).update(':').update(bytes)
  }
  const addValue = (value: unknown): void => {
    if (value === null) { add('n', Buffer.alloc(0)); return }
    if (typeof value === 'bigint') { add('i', Buffer.from(value.toString())); return }
    if (typeof value === 'number') { add('r', Buffer.from(String(value))); return }
    if (typeof value === 'string') { add('s', Buffer.from(value, 'utf8')); return }
    if (Buffer.isBuffer(value)) { add('b', value); return }
    throw new Error('نوع قيمة غير مدعوم عند فحص نسخة ما قبل الترحيل')
  }
  const objects = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type COLLATE BINARY, name COLLATE BINARY").raw(true).all() as unknown[][]
  for (const row of objects) { add('o', Buffer.from('schema')); for (const value of row) addValue(value) }
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name COLLATE BINARY").all() as { name: string }[]
  const quote = (name: string) => `"${name.replace(/"/g, '""')}"`
  for (const { name } of tables) {
    add('t', Buffer.from(name, 'utf8'))
    // table_xinfo يشمل الأعمدة المولدة (2/3) ويستبعد الأعمدة الافتراضية
    // المخفية (1) التي لا تُرجعها SELECT *. ننقل TEXT كبايتات لا كسلسلة JS:
    // فك UTF-8 غير الصالح قد يستبدل بايتات مختلفة بالمحرف نفسه ويخفي الفرق.
    const columns = (db.pragma(`table_xinfo(${quote(name)})`) as { name: string; hidden: number }[]).filter(column => column.hidden !== 1)
    if (!columns.length) throw new Error('تعذر فحص أعمدة أحد جداول النسخة قبل الترحيل')
    const valueSql = (column: string) => `CASE WHEN typeof(${quote(column)}) = 'text' THEN CAST(${quote(column)} AS BLOB) ELSE ${quote(column)} END`
    const select = columns.flatMap(({ name: column }) => [`typeof(${quote(column)})`, valueSql(column)]).join(', ')
    const order = columns.flatMap(({ name: column }) => [`typeof(${quote(column)})`, `${valueSql(column)} COLLATE BINARY`]).join(', ')
    const rows = db.prepare(`SELECT ${select} FROM ${quote(name)} ORDER BY ${order}`).safeIntegers(true).raw(true).iterate() as Iterable<unknown[]>
    for (const row of rows) { add('w', Buffer.from(String(row.length))); for (const value of row) addValue(value) }
  }
  return hash.digest('hex')
}

/** نسخة مستقلة قبل الترحيل، تُنشر فقط بعد فحص سلامتها ومطابقة كل الجداول.
 * المسار المُعاد خاص بالنسخة فقط؛ لا يضمن تجميد الكتّاب بعد إتمام النسخ.
 */
export async function verifiedMigrationBackup(db: Database.Database, backupsDir: string, migrationId: number): Promise<string> {
  if (!Number.isSafeInteger(migrationId) || migrationId < 1) throw new Error('معرّف نسخة الترحيل غير صالح')
  mkdirSync(backupsDir, { recursive: true })
  const base = `pre-migration-${migrationId}-${stamp()}-${randomUUID()}`
  const temporary = join(backupsDir, `${base}.tmp`), destination = join(backupsDir, `${base}.db`)
  // الملكية الحصرية تمنع استبدال ملف سابق حتى عند تزامن عمليتي ترحيل.
  writeFileSync(temporary, Buffer.alloc(0), { flag: 'wx', mode: 0o600 })
  try {
    await db.backup(temporary)
    const backup = new Database(temporary, { fileMustExist: true })
    let matches = false
    try {
      const checkpoint = backup.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[]
      if (checkpoint.some(row => row.busy !== 0) || backup.pragma('journal_mode = DELETE', { simple: true }) !== 'delete') throw new Error('تعذّر تثبيت نسخة ما قبل الترحيل كملف مستقل')
      if (backup.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('فحص سلامة نسخة ما قبل الترحيل فشل')
      matches = migrationBackupDigest(db) === migrationBackupDigest(backup)
    } finally { backup.close() }
    if (!matches) {
      // قد تكون النسخة سليمة وتمثل نقطة زمنية سابقة؛ احتفظ بها للمراجعة ولا
      // تعرضها كنسخة صالحة للاستعادة التلقائية. تحتوي بيانات محلية حساسة.
      const review = join(backupsDir, `${base}.review`)
      linkSync(temporary, review)
      throw new Error(`تغيرت القاعدة أثناء النسخ أو نسخة ما قبل الترحيل لا تطابق محتواها — لم يبدأ الترحيل. حُفظت نسخة حساسة للمراجعة في ${review}`)
    }
    // نفس القرص ونشر حصري: لا تظهر نسخة جزئية باسم db ولا نكتب فوق نسخة أخرى.
    linkSync(temporary, destination)
    return destination
  } finally {
    for (const suffix of ['', '-wal', '-shm']) { try { unlinkSync(temporary + suffix) } catch { /* ملفات النسخة المؤقتة فقط */ } }
  }
}

/** تحضير آلية كتابة ذرية بعد نسخة موثقة؛ لا توقف نوافذ Zustand أو تصرّف طوابيرها.
 * على المستدعي تنسيق كل الكتّاب قبل استخدامها؛ لا تُعد أداة ترحيل قائمة بذاتها.
 * يمنع BEGIN IMMEDIATE كاتب SQLite آخر حتى نهاية callback ويرفض المصدر المتغير بعد النسخة.
 */
export async function withVerifiedMigrationReservation<T>(db: Database.Database, backupsDir: string, migrationId: number, work: () => T): Promise<{ backupPath: string; result: T }> {
  if (db.inTransaction || db.readonly || db.name === ':memory:') throw new Error('حجز الترحيل يتطلب قاعدة ملف مفتوحة للكتابة خارج معاملة')
  const backupPath = await verifiedMigrationBackup(db, backupsDir, migrationId)
  const backup = new Database(backupPath, { readonly: true, fileMustExist: true })
  try {
    const digest = migrationBackupDigest(backup)
    const result = db.transaction(() => {
      if (migrationBackupDigest(db) !== digest) throw new Error('تغيرت القاعدة بعد النسخ وقبل الحجز؛ أُلغي الترحيل')
      const value = work()
      if (value !== null && (typeof value === 'object' || typeof value === 'function') && typeof (value as { then?: unknown }).then === 'function') throw new Error('عملية الترحيل يجب أن تكون متزامنة داخل المعاملة')
      return value
    }).immediate()
    return { backupPath, result }
  } finally { backup.close() }
}

export async function applyMigrationsTo(db: Database.Database, backupsDir: string, migrations: readonly { id: number; name: string; sql: string; apply?: (db: Database.Database) => void }[] = MIGRATIONS): Promise<void> {
  assertCompatibleSchema(db, migrations === MIGRATIONS ? COMPATIBLE_MIGRATIONS : migrations)
  const hasTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='migrations'").get() as { name: string } | undefined
  const applied = hasTable
    ? new Set((db.prepare('SELECT id FROM migrations').all() as { id: number }[]).map((row) => row.id))
    : new Set<number>()
  const fresh = !hasTable
  for (const migration of migrations) {
    if (applied.has(migration.id)) continue
    // data_version يرصد كاتباً على اتصال آخر؛ total_changes يرصد اتصالنا نفسه.
    // schema_version هنا رقم SQLite الداخلي، وليس meta.schema_version الخاص بالتطبيق.
    const version = db.pragma('data_version', { simple: true })
    const schemaCookie = db.pragma('schema_version', { simple: true })
    const changes = (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n
    if (!fresh) {
      await verifiedMigrationBackup(db, backupsDir, migration.id)
    }
    db.transaction(() => {
      if (db.pragma('data_version', { simple: true }) !== version || db.pragma('schema_version', { simple: true }) !== schemaCookie || (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n !== changes) throw new Error('تغيرت القاعدة أثناء النسخ قبل الترحيل — أُوقف الترحيل دون استبدال البيانات')
      // لا نمنع قاعدة قديمة بها مخالفات سابقة، لكن الترحيل لا يجوز أن يضيف مخالفة.
      const beforeForeignKeys = new Map<string, number>()
      for (const row of db.pragma('foreign_key_check') as unknown[]) { const key = JSON.stringify(row); beforeForeignKeys.set(key, (beforeForeignKeys.get(key) ?? 0) + 1) }
      db.exec(migration.sql)
      migration.apply?.(db)
      db.prepare('INSERT INTO migrations (id, name, at) VALUES (?, ?, ?)').run(migration.id, migration.name, nowIso())
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('schema_version', String(migration.id))
      const integrity = db.pragma('integrity_check', { simple: true }) as unknown
      if (integrity !== 'ok') throw new Error(`فحص سلامة القاعدة فشل داخل الترحيل: ${String(integrity)}`)
      for (const row of db.pragma('foreign_key_check') as unknown[]) {
        const key = JSON.stringify(row), remaining = beforeForeignKeys.get(key) ?? 0
        if (!remaining) throw new Error('الترحيل يضيف مخالفة علاقات — أُلغي دون استبدال البيانات')
        beforeForeignKeys.set(key, remaining - 1)
      }
    }).immediate()
  }
  const integrity = db.pragma('integrity_check', { simple: true }) as unknown
  if (integrity !== 'ok') throw new Error(`فحص سلامة القاعدة فشل بعد الترحيل: ${String(integrity)}`)
}

/** صف محذوف ناعماً؟ (كائن معامَل دفاعياً — deleted_at قد يأتي 0/1 من pragma) */
function rowIsDead(row: { deleted_at: string | null | 0 | 1 }): boolean {
  return row.deleted_at !== null && row.deleted_at !== 0 && row.deleted_at !== undefined
}

function readMeta(db: Database.Database, key: string): string | null {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined
  return row?.value ?? null
}

function readOrCreateDeviceId(db: Database.Database): string {
  const existing = (() => {
    try {
      return readMeta(db, 'device_id')
    } catch {
      return null
    }
  })()
  if (existing) return existing
  const id = randomUUID()
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('device_id', id)
  return id
}

/** رقم جهاز ثابت (5 بت — 32 جهازاً) مشتق من UUID الجهاز — يغذي بتات Snowflake */
function deviceNumber(deviceId: string): number {
  let hash = 0
  for (let i = 0; i < deviceId.length; i += 1) hash = (hash * 31 + deviceId.charCodeAt(i)) >>> 0
  return hash % 32
}

function stamp(): string {
  return nowIso().replace(/[:.]/g, '-')
}
