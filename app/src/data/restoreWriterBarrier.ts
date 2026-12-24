/**
 * حاجز مؤقت لكتّاب هذا المُصيّر فقط أثناء استعادة JSON. لا يقفل النوافذ
 * الأخرى أو عمليات SQLite الخارجية، ولا يجعل الكتابتين ذرّيتين.
 * يُحجز الكاتب قبل إدراج عملية LAN في الطابور، فتُصرّف العمليات المقبولة
 * حتى إن لم تكن بدأت بعد، وتُرفض الطلبات الجديدة طوال الاستعادة.
 */
let exclusive = false
let writers = 0
const drained = new Set<() => void>()

export function restoreWriterBarrierActive(): boolean { return exclusive }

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
  return () => { if (!released) { released = true; exclusive = false } }
}
