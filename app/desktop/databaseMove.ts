/** نقل قاعدة التشغيل: لا تُترك الواجهة تعمل على اتصال مغلق عند فشل النسخ أو المؤشر. */
export async function moveDatabaseWithRecovery(steps: {
  flush: () => Promise<void>
  close: () => void
  copy: () => void
  point: () => void
  reopenOriginal: () => Promise<void>
  resume: () => void
}): Promise<void> {
  let closed = false
  try {
    await steps.flush()
    steps.close()
    closed = true
    steps.copy()
    steps.point()
  } catch (error) {
    try {
      if (closed) await steps.reopenOriginal()
    } catch (reopenError) {
      throw new Error(`فشل النقل وتعذّرت إعادة فتح القاعدة الأصلية: ${String(reopenError)}. لا تواصل العمل؛ أعد تشغيل البرنامج وتواصل مع الدعم. سبب النقل: ${String(error)}`)
    } finally {
      steps.resume()
    }
    throw error
  }
}
