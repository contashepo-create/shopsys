/** إلغاء تعاوني للنسخ الدوارة السابقة عند بدء الإغلاق؛ لا يوقف SQLite بالقوة. */
export class BackupCancellationGroup {
  private readonly active = new Set<AbortController>()
  private readonly idleWaiters = new Set<() => void>()

  get hasActive(): boolean { return this.active.size > 0 }

  /** Must be called synchronously immediately before closing the connection. */
  assertIdleBeforeClose(): void {
    if (this.hasActive) throw new Error('نسخة من قاعدة البيانات لا تزال جارية — لم تُغلق القاعدة. انتظر انتهاء النسخ ثم أعد المحاولة')
  }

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
      if (!this.active.size) for (const wake of [...this.idleWaiters]) wake()
      parent?.removeEventListener('abort', abort)
    }
  }

  /** انتظار انتهاء الأعمال الملغاة أو إلغاء الانتظار عند انتهاء المهلة. */
  waitForIdle(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    if (!this.active.size) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => { this.idleWaiters.delete(onIdle); signal?.removeEventListener('abort', onAbort) }
      const onIdle = () => { cleanup(); resolve() }
      const onAbort = () => { cleanup(); reject(signal?.reason) }
      this.idleWaiters.add(onIdle)
      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted) onAbort()
      else if (!this.active.size) onIdle()
    })
  }

  cancelAll(): void {
    for (const controller of this.active) controller.abort()
  }
}
