/**
 * حاجز مؤقت لكتّاب هذا المُصيّر فقط أثناء استعادة JSON. لا يقفل النوافذ
 * الأخرى أو عمليات SQLite الخارجية، ولا يجعل الكتابتين ذرّيتين.
 * يُحجز الكاتب قبل إدراج عملية LAN في الطابور، فتُصرّف العمليات المقبولة
 * حتى إن لم تكن بدأت بعد، وتُرفض الطلبات الجديدة طوال الاستعادة.
 */
let exclusive = false
let writers = 0
let localWritesSealed = false
const drained = new Set<() => void>()

export function restoreWriterBarrierActive(): boolean { return exclusive }
export function restoreLocalWritesAreSealed(): boolean { return exclusive && localWritesSealed }

/** يُستخدم بعد تصريف الكتّاب وقبل أول كتابة غير ذرية فقط. */
export function sealRestoreLocalWrites(): void {
  if (!exclusive || writers !== 0) throw new Error('لم يُحجز حاجز الاستعادة أو لم تنتهِ الكتابات')
  localWritesSealed = true
}

/** يمنع إجراءات المتجر في هذا المُصيّر، ولا يمنع النوافذ الأخرى. */
export function assertRestoreLocalWritesAllowed(): void {
  if (localWritesSealed) throw new Error('العمل متوقف أثناء الاستعادة أو بعد تعذر تأكيدها — أعد تشغيل البرنامج وراجع النسخ قبل المتابعة')
}

/** يعيد مُحرِّراً idempotent أو null إذا بدأت الاستعادة بالفعل. */
export function enterRestoreSensitiveWriter(): (() => void) | null {
  if (exclusive) return null
  writers += 1
  let left = false
  return () => {
    if (left) return
    left = true
    writers -= 1
    if (writers === 0) for (const resolve of drained) resolve()
  }
}

/** لا تبدأ إعادة ترطيب بعد حجز الاستعادة، وانتظر ما بدأ منها قبل الحجز. */
export function trackRestoreSensitiveHydration(work: () => void | Promise<void>): void | Promise<void> {
  assertRestoreLocalWritesAllowed()
  const leave = enterRestoreSensitiveWriter()
  if (!leave) throw new Error('استعادة البيانات جارية — لم تبدأ إعادة الترطيب')
  try {
    const result = work()
    if (result && typeof result.then === 'function') return Promise.resolve(result).finally(leave)
    leave()
    return result
  } catch (error) {
    leave()
    throw error
  }
}

/**
 * يبدأ المنع فوراً قبل انتظار أي كاتب. إذا لم تنتهِ الكتابات في المهلة،
 * يفشل قبل الاستعادة ويُحرّر الحاجز؛ لا يدّعي إلغاء العملية القديمة.
 */
export async function acquireRestoreWriterBarrier(timeoutMs = 30_000): Promise<() => void> {
  if (exclusive) throw new Error('استعادة أخرى جارية في هذه النافذة')
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('مهلة حاجز الاستعادة غير صالحة')
  exclusive = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let onDrained: (() => void) | undefined
  try {
    if (writers > 0) await new Promise<void>((resolve, reject) => {
      onDrained = resolve
      drained.add(resolve)
      timer = setTimeout(() => reject(new Error('لم تنتهِ العمليات الجارية قبل الاستعادة — لم تبدأ الكتابة')), timeoutMs)
    })
  } catch (error) {
    exclusive = false
    throw error
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    if (onDrained) drained.delete(onDrained)
  }
  let released = false
  return () => { if (!released) { released = true; localWritesSealed = false; exclusive = false } }
}

/** حاجز لعملية ترحيل ذرية في هذا المُصيّر وحده، بعد تصريف الكتابات المقبولة.
 * لا يحل محل تنسيق النوافذ الأخرى أو ضمان ذرية عملية الترحيل نفسها. */
export async function withLocalMigrationWriterBarrier<T>(work: () => Promise<T>, timeoutMs = 30_000): Promise<T> {
  const release = await acquireRestoreWriterBarrier(timeoutMs)
  try {
    sealRestoreLocalWrites()
    return await work()
  } finally { release() }
}
