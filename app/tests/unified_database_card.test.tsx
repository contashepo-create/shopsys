import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import { RestorePairCoordinator, type RestoreContext } from '../desktop/sqlite/restorePairCoordinator.ts'
import { UnifiedDatabaseCard } from '../src/ui/components/UnifiedDatabaseCard.tsx'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import * as persistence from '../src/data/persistentStorage.ts'
import * as desktop from '../src/data/desktopBridge.ts'
import * as secure from '../src/data/secureStorage.ts'
import * as barrier from '../src/data/restoreWriterBarrier.ts'

const releases: Array<() => void> = []
const data = useRawDataStore.getState(), settings = useAppStore.getState()
afterEach(() => { cleanup(); for (const release of releases.splice(0)) release(); vi.restoreAllMocks(); useRawDataStore.setState(data); useAppStore.setState(settings) })
function prepare(transition: (...args: any[]) => Promise<unknown>) {
  vi.spyOn(desktop, 'isElectronRuntime').mockReturnValue(true)
  vi.spyOn(desktop, 'desktopBridge').mockReturnValue({ database: { unifiedRuntimeStatus: async () => 'legacy', checkRestoreReady: async () => true, transitionUnifiedRuntime: transition } } as never)
  vi.spyOn(persistence, 'flushPendingDesktopSnapshots').mockResolvedValue()
  vi.spyOn(secure, 'flushSecureStorageWrites').mockResolvedValue()
  const acquire = barrier.acquireRestoreWriterBarrier
  vi.spyOn(barrier, 'acquireRestoreWriterBarrier').mockImplementation(async (...args) => { const release = await acquire(...args); releases.push(release); return release })
}
async function submit() {
  const view = render(<UnifiedDatabaseCard />)
  await screen.findByText(/الوضع الحالي: التشغيل السابق/)
  fireEvent.change(view.container.querySelector('input[type="password"]')!, { target: { value: '123456' } })
  fireEvent.change(view.container.querySelector('input:not([type="password"])')!, { target: { value: 'تفعيل' } })
  fireEvent.click(screen.getByRole('button', { name: 'تفعيل التشغيل الموحّد' }))
}

it('تصل الواجهة إلى المنسّق ونسختيه وSQLite ثم تبقي الحاجز مختوماً', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'unified-card-'))
  const db = await ShopsysDatabase.open(join(dir, 'main.db'), { backupsDir: join(dir, 'backups'), deviceId: 'test' })
  try {
    const pin = '123456', hash = createHash('sha256').update(`tahakam:${pin}`).digest('hex')
    const app = useAppStore.persist.getOptions().partialize!(useAppStore.getState())
    db.saveSnapshot({ storeName: 'shopsys-app', expectedRevision: 0, payloadJson: JSON.stringify({ state: app, version: 1 }) })
    db.saveSnapshot({ storeName: 'shopsys-data', expectedRevision: 0, payloadJson: JSON.stringify({ state: { ...useRawDataStore.getState(), ownerPinHash: hash }, version: 1 }) })
    const ctx: RestoreContext = { senderId: 1, mainWindowId: 1, authorized: true, trusted: true, satelliteCount: 0, writersDrained: true, database: db }
    const coordinator = new RestorePairCoordinator(db, Buffer.alloc(0), () => ctx, async () => {
      const one = join(dir, 'one'), two = join(dir, 'two'); mkdirSync(one); mkdirSync(two)
      const paths = [join(one, 'backup.db'), join(two, 'backup.db')]
      await db.raw.backup(paths[0]); await db.raw.backup(paths[1]); return paths
    })
    const transition = vi.fn(async (input: { userId: number | null; pin: string; mode: 'active' | 'legacy' }) => ({ ok: true, ...await coordinator.transition({ ...input, senderId: 1 }) }))
    prepare(transition)
    await submit()
    await waitFor(() => expect(coordinator.mayRestart(1)).toBe(true), { timeout: 5000 })
    expect(transition).toHaveBeenCalledTimes(1)
    expect(db.getMeta('unified_runtime_mode')).toBe('active')
    expect(barrier.restoreLocalWritesAreSealed()).toBe(true)
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }) }
})

it('يحرر الحاجز عند رفض مؤكد ويبقيه مختوماً عند فقد الرد', async () => {
  const transition = vi.fn().mockResolvedValueOnce({ ok: false, error: 'فشل النسخ' }).mockRejectedValueOnce(new Error('lost reply'))
  prepare(transition)
  await submit()
  expect((await screen.findByRole('alert')).textContent).toContain('فشل النسخ')
  expect(barrier.restoreWriterBarrierActive()).toBe(false)
  fireEvent.change(document.querySelector('input[type="password"]')!, { target: { value: '123456' } })
  fireEvent.click(screen.getByRole('button', { name: 'تفعيل التشغيل الموحّد' }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('تعذّر تأكيد النتيجة'))
  expect(barrier.restoreLocalWritesAreSealed()).toBe(true)
  expect((screen.getByRole('button', { name: 'تفعيل التشغيل الموحّد' }) as HTMLButtonElement).disabled).toBe(true)
})

it('يعرض ترقية صريحة للمخطط القديم عبر حاجز الصيانة نفسه', async () => {
  const transition=vi.fn(async (_input:{userId:number|null;pin:string;mode:'active'|'legacy'})=>({ok:false as const,error:'فشل النسخ'}))
  prepare(transition)
  vi.mocked(desktop.desktopBridge).mockReturnValue({ database: { unifiedRuntimeStatus: async () => 'active', schemaVersion: async () => 6, checkRestoreReady: async () => true, transitionUnifiedRuntime: transition } } as never)
  const view=render(<UnifiedDatabaseCard />)
  await screen.findByRole('button',{name:'ترقية مخطط التشغيل الموحّد'})
  fireEvent.change(view.container.querySelector('input[type="password"]')!,{target:{value:'123456'}})
  fireEvent.change(view.container.querySelector('input:not([type="password"])')!,{target:{value:'ترقية'}})
  fireEvent.click(screen.getByRole('button',{name:'ترقية مخطط التشغيل الموحّد'}))
  await waitFor(()=>expect(transition).toHaveBeenCalledTimes(1))
  expect(transition.mock.calls[0][0].mode).toBe('active')
  expect((await screen.findByRole('alert')).textContent).toContain('فشل النسخ')
})
