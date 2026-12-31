/** Tracks accepted operations including those waiting in a queue. */
export class MaintenanceActivity {
  private count = 0
  isBusy(): boolean { return this.count !== 0 }
  enter(allowed: boolean): (() => void) | null {
    if (!allowed) return null
    this.count++
    let released = false
    return () => { if (!released) { released = true; this.count-- } }
  }
}

/** Never close a connection while its migration/restore is still using it. */
export function maintenanceQuitDecision(phase: 'idle' | 'draining' | 'writing', restoreSealed: boolean): 'normal' | 'wait' | 'restart' {
  if (phase === 'idle') return 'normal'
  return restoreSealed ? 'restart' : 'wait'
}
