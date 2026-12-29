/** منسّق الصلاحية والنسخ والمعاملة الذرية في العملية الرئيسية. */
import Database from 'better-sqlite3'
import { lstatSync, realpathSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { backupDestinationsDistinct } from '../backupRetentionSafety.ts'
import { assertBackupRestoreHistory, assertFileRestoreHistory } from '../fileRestoreHistory.ts'
import { fingerprintRestoreFile } from '../fileRestoreStage.ts'
import { decryptSnapshot } from '../snapshotKeyProbe.ts'
import { assertLanClientStopped } from '../maintenanceLanClient.ts'
import { authorizeRestorePermission } from '../restoreAuthorization.ts'
import { AtomicRestoreReservation, type AtomicRestoreAuthority } from './atomicRestoreReservation.ts'
import { commitHistoryCheckedRestorePair } from './restorePairHistory.ts'
import type { ShopsysDatabase } from './storage.ts'

type Request = Parameters<ShopsysDatabase['saveSnapshotPair']>[0]
type Result = ReturnType<ShopsysDatabase['saveSnapshotPair']>
export type RestoreContext = AtomicRestoreAuthority & { writersDrained: boolean; database: ShopsysDatabase | null }
type Attempt = { count: number; windowStart: number; lockedUntil: number }

/** تأتي التوابع من العملية الرئيسية فقط؛ لا تُقفل النوافذ أو العمليات الخارجية تلقائياً. */
export class RestorePairCoordinator {
  private phase: 'idle' | 'preparing' | 'sealed' = 'idle'
  private owner: number | null = null
  private readonly attempts = new Map<number, Attempt>()
  private readonly db: ShopsysDatabase
  private readonly key: Buffer
  private readonly context: () => RestoreContext
  private readonly backup: () => Promise<string[]>
  constructor(db: ShopsysDatabase, key: Buffer, context: () => RestoreContext, backup: () => Promise<string[]>) {
    this.db = db; this.key = key; this.context = context; this.backup = backup
  }
  blocksWrites(): boolean { return this.phase !== 'idle' }
  blocksWindowOpen(): boolean { return this.phase !== 'idle' }
  mayRestart(senderId: number): boolean { return this.phase === 'sealed' && this.owner === senderId }
  private checkContext(senderId: number): RestoreContext {
    const ctx = this.context()
    if (!Number.isSafeInteger(senderId) || senderId <= 0 || ctx.senderId !== senderId || ctx.mainWindowId !== senderId || !ctx.authorized || !ctx.trusted || ctx.satelliteCount !== 0 || !ctx.writersDrained || ctx.database !== this.db) throw new Error('تغيّرت النافذة أو الصلاحية أو القاعدة أو الكتّاب — لم تبدأ الاستعادة')
    return ctx
  }
  private permitted(userId: unknown, pin: unknown, now: number): boolean {
    const [app, data] = this.db.getSnapshotPair()
    const plain = (payload: string | null) => payload?.startsWith('enc:') ? decryptSnapshot(payload, this.key) : payload
    return authorizeRestorePermission({ appPayload: plain(app.payloadJson), dataPayload: plain(data.payloadJson), userId, pin, now })
  }
  private authorize(senderId: number, userId: unknown, pin: unknown, now: number): void {
    const attempt = this.attempts.get(senderId)
    if (attempt && attempt.lockedUntil > now) throw new Error('محاولات كثيرة؛ انتظر قبل إعادة المحاولة')
    if (!this.permitted(userId, pin, now)) {
      const next = attempt && now - attempt.windowStart < 10 * 60_000 ? attempt : { count: 0, windowStart: now, lockedUntil: 0 }
      next.count++
      if (next.count >= 5) next.lockedUntil = now + 15 * 60_000
      this.attempts.set(senderId, next)
      throw new Error('تعذر اعتماد صلاحية الاستعادة')
    }
    this.attempts.delete(senderId)
  }
  private rejectLanClient(request: Request): void {
    const [currentApp] = this.db.getSnapshotPair()
    const incoming = request?.snapshots?.filter(row => row?.storeName === 'shopsys-app')
    if (!Array.isArray(incoming) || incoming.length !== 1) throw new Error('لقطة الإعدادات غير صالحة')
    assertLanClientStopped(currentApp.payloadJson, this.key)
    assertLanClientStopped(incoming[0].payloadJson, this.key)
  }
  private verifyBackups(paths: string[]): Array<{ path: string; fingerprint: string }> {
    if (!Array.isArray(paths) || paths.length !== 2 || paths.some(path => typeof path !== 'string') || !backupDestinationsDistinct(paths.map(dirname))) throw new Error('يلزم وجود نسختين سليمتين في مجلدين مختلفين')
    const livePath = this.db.raw.name
    const live = statSync(livePath), first = lstatSync(paths[0]), second = lstatSync(paths[1])
    const same = (a: typeof live, b: typeof live) => a.dev === b.dev && a.ino !== 0 && a.ino === b.ino
    if (!first.isFile() || first.isSymbolicLink() || !second.isFile() || second.isSymbolicLink() || same(first, second) || same(first, live) || same(second, live) || realpathSync(paths[0]) === realpathSync(paths[1]) || realpathSync(paths[0]) === realpathSync(livePath) || realpathSync(paths[1]) === realpathSync(livePath)) throw new Error('ملفات النسخ ليست مستقلة')
    const current = this.db.raw.prepare("SELECT store_name,revision,payload_json FROM snapshots WHERE store_name IN ('shopsys-app','shopsys-data') ORDER BY store_name").all() as { store_name: string; revision: number; payload_json: string | null }[]
    if (current.length !== 2) throw new Error('لقطتا القاعدة غير متاحتين')
    const verified: Array<{ path: string; fingerprint: string }> = []
    for (const path of paths) {
      // النسخة يجب أن تكون مكتفية بذاتها، لا تعتمد على WAL أو journal جانبي.
      for (const suffix of ['-wal', '-shm', '-journal']) {
        try { lstatSync(path + suffix) } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
          throw error
        }
        throw new Error('النسخة الاحتياطية لها ملفات جانبية — لم تبدأ الاستعادة')
      }
      const fingerprint = fingerprintRestoreFile(path)
      const snapshot = new Database(path, { readonly: true, fileMustExist: true })
      try {
        if (snapshot.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('نسخة احتياطية تالفة')
        const rows = snapshot.prepare("SELECT store_name,revision,payload_json FROM snapshots WHERE store_name IN ('shopsys-app','shopsys-data') ORDER BY store_name").all() as { store_name: string; revision: number; payload_json: string | null }[]
        if (rows.length !== 2 || rows.some((row, i) => row.store_name !== current[i].store_name || row.revision !== current[i].revision || row.payload_json !== current[i].payload_json)) throw new Error('النسخة الاحتياطية لا تطابق اللقطات الحالية')
        assertFileRestoreHistory(this.db.raw, path, this.key)
      } finally { snapshot.close() }
      assertBackupRestoreHistory(path, livePath, this.key)
      if (!lstatSync(path).isFile() || fingerprintRestoreFile(path) !== fingerprint) throw new Error('تغيّرت نسخة الأمان أثناء التحقق')
      verified.push({ path, fingerprint })
    }
    return verified
  }
  async restore(args: { senderId: number; userId: unknown; pin: unknown; request: Request }, now = Date.now()): Promise<Result> {
    if (this.phase !== 'idle') throw new Error('عملية استعادة أخرى جارية أو اكتملت — أعد التشغيل')
    this.checkContext(args.senderId)
    this.authorize(args.senderId, args.userId, args.pin, now)
    this.rejectLanClient(args.request)
    this.phase = 'preparing'
    let reservation: AtomicRestoreReservation | null = null
    try {
      const files = await this.backup()
      this.checkContext(args.senderId)
      const verified = this.verifyBackups(files)
      this.checkContext(args.senderId)
      if (!this.permitted(args.userId, args.pin, Date.now())) throw new Error('تغيّرت صلاحية الاستعادة أثناء النسخ')
      this.rejectLanClient(args.request)
      for (const { path, fingerprint } of verified) if (!lstatSync(path).isFile() || fingerprintRestoreFile(path) !== fingerprint) throw new Error('تغيّرت نسخة الأمان قبل الاستعادة')
      reservation = new AtomicRestoreReservation({ saveSnapshotPair: request => commitHistoryCheckedRestorePair(this.db, request, this.key) })
      const result = reservation.commit(this.checkContext(args.senderId), args.request)
      this.phase = 'sealed'; this.owner = args.senderId
      return result
    } catch (error) {
      if (reservation?.blocksWrites()) { this.phase = 'sealed'; this.owner = args.senderId }
      else { this.phase = 'idle'; this.owner = null }
      throw error
    }
  }
  /** نفس صلاحية وحجز الاستعادة قبل تغيير وضع التشغيل الدائم. */
  async transition(args: { senderId: number; userId: unknown; pin: unknown; mode: 'active' | 'legacy' }, now = Date.now()): Promise<{ backupPath: string }> {
    if (this.phase !== 'idle') throw new Error('عملية صيانة أخرى جارية أو اكتملت — أعد التشغيل')
    if (args.mode !== 'active' && args.mode !== 'legacy') throw new Error('وضع تشغيل القاعدة غير صالح')
    this.checkContext(args.senderId)
    this.authorize(args.senderId, args.userId, args.pin, now)
    assertLanClientStopped(this.db.getSnapshotPair()[0].payloadJson, this.key)
    this.phase = 'preparing'
    try {
      const files = await this.backup()
      this.checkContext(args.senderId)
      const verified = this.verifyBackups(files)
      const assertReady = () => {
        this.checkContext(args.senderId)
        if (!this.permitted(args.userId, args.pin, Date.now())) throw new Error('تغيّرت صلاحية الصيانة أثناء النسخ')
        assertLanClientStopped(this.db.getSnapshotPair()[0].payloadJson, this.key)
        for (const { path, fingerprint } of verified) if (!lstatSync(path).isFile() || fingerprintRestoreFile(path) !== fingerprint) throw new Error('تغيّرت نسخة الأمان قبل تغيير الوضع')
      }
      assertReady()
      const result = await this.db.transitionUnifiedRuntime(args.mode, this.key, assertReady)
      this.phase = 'sealed'; this.owner = args.senderId
      return result
    } catch (error) {
      if (this.db.isLifecycleSealed()) { this.phase = 'sealed'; this.owner = args.senderId }
      else { this.phase = 'idle'; this.owner = null }
      throw error
    }
  }

}
