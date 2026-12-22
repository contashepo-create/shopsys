import { it, expect, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import type { ShopsysDesktopBridge } from '../src/data/desktopBridge.ts'

it('دفعة جزئية تستمر بعد إغلاق SQLite وإعادة ترطيب المتجر ثم يمكن إكمالها', async () => {
  const root = mkdtempSync(join(tmpdir(), 'daily-work-sqlite-')), path = join(root, 'test.db')
  let db = await ShopsysDatabase.open(path), open = true
  window.shopsysDesktop = { runtime: 'electron', database: {
    getSnapshot: async (name: string) => db.getSnapshot(name),
    saveSnapshot: async (input: Parameters<ShopsysDatabase['saveSnapshot']>[0]) => db.saveSnapshot(input),
  } } as unknown as ShopsysDesktopBridge
  try {
    const { useAppStore } = await import('../src/stores/app.store.ts')
    const { useDataStore } = await import('../src/data/repo.ts')
    const { flushPendingDesktopSnapshots } = await import('../src/data/persistentStorage.ts')
    await Promise.all([useAppStore.persist.rehydrate(), useDataStore.persist.rehydrate()])
    useAppStore.setState(s => ({ setup: { ...s.setup, allowNegativeTreasury: true } }))
    const state = useDataStore.getState()
    const worker = state.addDailyWorker({ nameAr: 'عامل اختبار', phone: '', dailyWageMinor: 18000 })
    state.addDailyWorkRecord({ workerId: worker.id, projectId: null, date: '2026-01-01', days: 1, notes: 'تركيب أرضيات' })
    state.settleDailyWorker(worker.id, '1101', 4000)
    await flushPendingDesktopSnapshots()
    db.close(); open = false
    db = await ShopsysDatabase.open(path); open = true
    vi.resetModules()
    const app = await import('../src/stores/app.store.ts'), data = await import('../src/data/repo.ts')
    await Promise.all([app.useAppStore.persist.rehydrate(), data.useDataStore.persist.rehydrate()])
    const loaded = data.useDataStore.getState()
    expect(loaded.dailyWorkRecords[0].payments?.[0].amountMinor).toBe(4000)
    expect(loaded.dailyWorkRecords[0].notes).toBe('تركيب أرضيات')
    expect(loaded.journal.some(j => j.id === loaded.dailyWorkRecords[0].payments?.[0].entryId)).toBe(true)
    expect(loaded.settleDailyWorker(worker.id, '1101').total).toBe(14000)
    const restartedStorage = await import('../src/data/persistentStorage.ts')
    await restartedStorage.flushPendingDesktopSnapshots()
  } finally {
    if (open) db.close()
    delete window.shopsysDesktop
    rmSync(root, { recursive: true, force: true })
  }
})
