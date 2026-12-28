/** تنسيق تجريبي لعملية الاستعادة الذرية في العملية الرئيسية، دون أي IPC أو تفعيل إنتاجي. */
import type { ShopsysDatabase } from './storage.ts'

export type AtomicRestoreAuthority = {
  senderId: number
  mainWindowId: number | null
  authorized: boolean
  trusted: boolean
  satelliteCount: number
}
type PairInput = Parameters<ShopsysDatabase['saveSnapshotPair']>[0]
type PairResult = ReturnType<ShopsysDatabase['saveSnapshotPair']>

/**
 * يمنع كتابات ونوافذ جديدة طوال الاستعادة، وبعد نجاحها حتى إعادة تشغيل العملية.
 * لا يستبدل حراس التاريخ والنسخ القبلية أو حجز SQLite ولا يدير عمليات خارج Electron.
 * لا يقبل callback عاماً: تنفيذه الوحيد معاملة saveSnapshotPair المتزامنة.
 */
export class AtomicRestoreReservation {
  private phase: 'idle' | 'writing' | 'committed' = 'idle'
  private owner: number | null = null
  private readonly database: Pick<ShopsysDatabase, 'saveSnapshotPair'>
  constructor(database: Pick<ShopsysDatabase, 'saveSnapshotPair'>) { this.database = database }

  blocksWrites(): boolean { return this.phase !== 'idle' }
  blocksWindowOpen(): boolean { return this.phase !== 'idle' }

  commit(authority: AtomicRestoreAuthority, input: PairInput): PairResult {
    if (this.phase !== 'idle') throw new Error('عملية صيانة أو استعادة أخرى جارية')
    if (!Number.isSafeInteger(authority.senderId) || authority.senderId <= 0 || authority.senderId !== authority.mainWindowId || !authority.authorized || !authority.trusted) throw new Error('الاستعادة متاحة للنافذة الرئيسية الموثوقة والمصرح لها فقط')
    if (authority.satelliteCount !== 0) throw new Error('أغلق النوافذ الأخرى قبل الاستعادة')
    this.phase = 'writing'; this.owner = authority.senderId
    let result: PairResult
    try { result = this.database.saveSnapshotPair(input) }
    catch (error) { this.phase = 'idle'; this.owner = null; throw error }
    // إن خالف محول المستقبل العقد المتزامن لا نعلم هل انتهى الحفظ؛ نبقي
    // الحجز حتى إعادة التشغيل بدلاً من السماح بكتابات بعد نتيجة مجهولة.
    if (result !== null && typeof result === 'object' && typeof (result as { then?: unknown }).then === 'function') {
      this.phase = 'committed'
      throw new Error('نتيجة الاستعادة غير متزامنة وغير مؤكدة — أعد التشغيل وراجع البيانات')
    }
    this.phase = 'committed'
    return result
  }

  /** لا يُحرّر الحجز هنا: لا بد من إنهاء العملية وإعادة فتحها قبل قبول الكتّاب. */
  mayRestart(senderId: number): boolean { return this.phase === 'committed' && this.owner === senderId }
}
