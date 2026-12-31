/** مسار IPC لصيانة وضع المجال، مشترك بين التطبيق واختبار Electron. */
import type { BrowserWindow, IpcMainInvokeEvent, WebContents } from 'electron'
import type { ShopsysDatabase } from './sqlite/storage.ts'
import type { RestorePairCoordinator } from './sqlite/restorePairCoordinator.ts'

type Phase = 'idle' | 'draining' | 'writing'
type TransitionArgs = { userId: unknown; pin: unknown; mode: 'active' | 'legacy' }
type Dependencies = {
  requireAuthorized: (id: number) => void
  isAuthorized: (id: number) => boolean
  trusted: (sender: WebContents) => boolean
  mainWindow: () => BrowserWindow | null
  database: () => ShopsysDatabase
  phase: () => Phase
  setPhase: (phase: Phase) => void
  coordinatorBlocked: () => boolean
  coordinatorFor: (target: ShopsysDatabase, sender: WebContents) => RestorePairCoordinator
  satellites: () => number
  lanRunning: () => boolean
  writersBusy: () => boolean
  shuttingDown: () => boolean
  flush: () => Promise<void>
  restart: () => void
}

/** لا يحجز الصلاحية أو النسخ بمفرده؛ المنسق يتحقق منهما بعد تصريف الواجهة. */
export function createUnifiedTransitionHandler(deps: Dependencies) {
  return async (event: IpcMainInvokeEvent, args: TransitionArgs) => {
    const sender = event.sender
    deps.requireAuthorized(sender.id)
    const win = deps.mainWindow()
    if (!win || win.isDestroyed() || win.webContents.id !== sender.id || !deps.trusted(sender)) throw new Error('افتح صيانة القاعدة من النافذة الرئيسية الموثوقة')
    if (args?.mode !== 'active' && args?.mode !== 'legacy') throw new Error('وضع تشغيل القاعدة غير صالح')
    if (deps.phase() !== 'idle' || deps.coordinatorBlocked() || deps.satellites() !== 0 || deps.lanRunning() || deps.writersBusy() || deps.shuttingDown()) throw new Error('أغلق النوافذ الأخرى وأوقف الشبكة وانتظر العمليات قبل الصيانة')
    const target = deps.database(), wasEnabled = win.isEnabled()
    const coordinator = deps.coordinatorFor(target, sender)
    deps.setPhase('draining')
    try {
      if (wasEnabled) win.setEnabled(false)
      await deps.flush()
      if (win.isDestroyed() || sender.isDestroyed() || deps.database() !== target || deps.satellites() !== 0 || deps.lanRunning() || deps.writersBusy() || !deps.isAuthorized(sender.id) || !deps.trusted(sender) || deps.shuttingDown()) throw new Error('تغيّرت الجلسة أو النوافذ أو القاعدة قبل الصيانة')
      deps.setPhase('writing')
      const result = await coordinator.transition({ senderId: sender.id, userId: args.userId, pin: args.pin, mode: args.mode })
      deps.restart()
      return { ok: true as const, ...result }
    } catch (error) {
      if (coordinator.blocksWrites()) throw error
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) }
    } finally {
      if (!coordinator.blocksWrites()) {
        deps.setPhase('idle')
        if (!win.isDestroyed()) { win.webContents.send('persistence:resume'); if (wasEnabled) win.setEnabled(true) }
      }
    }
  }
}
