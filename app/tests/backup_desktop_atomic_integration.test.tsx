import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import { RestorePairCoordinator, type RestoreContext } from '../desktop/sqlite/restorePairCoordinator.ts'
import { BackupPage } from '../src/ui/pages/BackupPage.tsx'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { buildBackup } from '../src/core/backup.ts'
import * as persistence from '../src/data/persistentStorage.ts'
import * as desktop from '../src/data/desktopBridge.ts'
import * as secure from '../src/data/secureStorage.ts'
import * as barrier from '../src/data/restoreWriterBarrier.ts'
import type { DesktopDatabaseBridge } from '../src/data/desktopBridge.ts'

const initialData = useRawDataStore.getState(), initialApp = useAppStore.getState()
const releases: Array<() => void> = []
afterEach(() => { cleanup(); for (const release of releases.splice(0)) release(); vi.restoreAllMocks(); useRawDataStore.setState(initialData); useAppStore.setState(initialApp) })

it('تسلك واجهة JSON طريقاً ذريعاً من التخزين الفعلي إلى منسق SQLite ونسختيه', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'restore-ui-integrated-'))
  const db = await ShopsysDatabase.open(join(dir, 'main.db'), { backupsDir: join(dir, 'backups'), deviceId: 'test' })
  try {
    const pin = '123456', ownerPinHash = createHash('sha256').update(`tahakam:${pin}`).digest('hex')
    useRawDataStore.setState({ ownerPinHash, currentUserId: null, loggedOut: false, journal: [], auditLog: [], customers: [], projects: [] } as never)
    const storeState = JSON.parse(JSON.stringify(useRawDataStore.getState())) as Record<string, unknown>
    const partialize = useAppStore.persist.getOptions().partialize
    if (!partialize) throw new Error('إعدادات التخزين غير متاحة')
    const appState = JSON.parse(JSON.stringify(partialize(useAppStore.getState()))) as Record<string, unknown>
    const appJson = JSON.stringify({ state: appState, version: 1 }), dataJson = JSON.stringify({ state: storeState, version: 1 })
    db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 0, payloadJson: appJson })
    db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: dataJson })
    const bridge = { getSnapshot: async (name: string) => db.getSnapshot(name), saveSnapshot: async (input: Parameters<typeof db.saveSnapshot>[0]) => db.saveSnapshot(input) } as DesktopDatabaseBridge
    const settings = new persistence.DesktopStateStorage(bridge, null), dataStore = new persistence.DesktopStateStorage(bridge, null)
    const ctx: RestoreContext = { senderId: 1, mainWindowId: 1, authorized: true, trusted: true, satelliteCount: 0, writersDrained: true, database: db }
    const coordinator = new RestorePairCoordinator(db, Buffer.alloc(0), () => ctx, async () => {
      const one = join(dir, 'one'), two = join(dir, 'two'); mkdirSync(one); mkdirSync(two)
      const paths = [join(one, 'backup.db'), join(two, 'backup.db')]
      await db.raw.backup(paths[0]); await db.raw.backup(paths[1]); return paths
    })
    const pair = vi.fn(async (input: { userId: number | null; pin: string; request: Parameters<typeof db.saveSnapshotPair>[0] }) => ({ ok: true as const, ...await coordinator.restore({ senderId: 1, ...input }) }))
    vi.spyOn(desktop, 'isElectronRuntime').mockReturnValue(true)
    vi.spyOn(desktop, 'desktopBridge').mockReturnValue({ database: { ...bridge, checkRestoreReady: async () => true, restoreSnapshotPair: pair } } as never)
    vi.spyOn(persistence, 'settingsAppStorage').mockReturnValue(settings)
    vi.spyOn(persistence, 'appStorage').mockReturnValue(dataStore)
    vi.spyOn(persistence, 'flushPendingDesktopSnapshots').mockResolvedValue()
    vi.spyOn(secure, 'flushSecureStorageWrites').mockResolvedValue()
    const acquire = barrier.acquireRestoreWriterBarrier
    vi.spyOn(barrier, 'acquireRestoreWriterBarrier').mockImplementation(async (...args) => { const release = await acquire(...args); releases.push(release); return release })
    const backup = buildBackup({ appState: { state: appState }, storeState: { state: storeState }, appDataVersion: 1, shopName: 'اختبار' })
    const view = render(<BackupPage />)
    fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [new File([JSON.stringify(backup)], 'backup.json', { type: 'application/json' })] } })
    await screen.findByText('نسخة سليمة — البصمة مطابقة')
    fireEvent.change(screen.getByPlaceholderText('اكتب هنا…'), { target: { value: 'استبدال' } })
    fireEvent.change(view.container.querySelector('input[type="password"]')!, { target: { value: pin } })
    fireEvent.click(screen.getByText('استعادة الآن'))
    await waitFor(() => expect(coordinator.mayRestart(1)).toBe(true), { timeout: 5000 })
    expect(pair).toHaveBeenCalledTimes(1)
    expect(db.getSnapshotPair().map(row => row.revision)).toEqual([2, 2])
    expect(barrier.restoreLocalWritesAreSealed()).toBe(true)
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})
