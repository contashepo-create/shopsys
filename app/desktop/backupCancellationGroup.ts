/** إلغاء تعاوني للنسخ الدوارة السابقة عند بدء الإغلاق؛ لا يوقف SQLite بالقوة. */
export class BackupCancellationGroup {
  private readonly active = new Set<AbortController>()

  async run<T>(parent: AbortSignal | undefined, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    parent?.throwIfAborted()
    const controller = new AbortController()
    const abort = () => controller.abort()
    this.active.add(controller)
    parent?.addEventListener('abort', abort, { once: true })
    // الإشارة قد تتغير قبل تسجيل المستمع لدى تطبيق بديل لـ AbortSignal.
    if (parent?.aborted) controller.abort()
    try {
      controller.signal.throwIfAborted()
      return await operation(controller.signal)
    } finally {
      this.active.delete(controller)
      parent?.removeEventListener('abort', abort)
    }
  }

  cancelAll(): void {
    for (const controller of this.active) controller.abort()
  }
}
