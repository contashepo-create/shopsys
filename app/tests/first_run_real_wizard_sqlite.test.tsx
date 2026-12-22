import { it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import { resolveDbPathAt, setCustomDbPathAt } from '../desktop/dbLocation.ts'
import { authorizeDesktopIdentity, hasConfiguredDesktopAuth, persistedAuthState } from '../desktop/sessionAuthorization.ts'
import type { ShopsysDesktopBridge } from '../src/data/desktopBridge.ts'

it('المعالج الحقيقي مع SQLite: تسجيل ثم إعادة فتح القاعدة المخصصة ثلاث مرات', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wizard-sqlite-'))
  const profile = join(root, 'profile'), chosen = join(root, 'C', 'بيانات العميل')
  mkdirSync(profile, { recursive: true }); mkdirSync(chosen, { recursive: true })
  setCustomDbPathAt(profile, join(chosen, 'shopsys.db'))
  const path = resolveDbPathAt(profile).dbPath
  let db = await ShopsysDatabase.open(path)
  let open = true, authorized = false, diskFailure = false
  vi.stubGlobal('fetch', vi.fn((url: string) => String(url).includes('/register')
    ? Promise.resolve(new Response(JSON.stringify({ ok: true, isNew: true }), { status: 200 }))
    : Promise.reject(new Error('offline'))))
  const database = {
    getSnapshot: async (name: string) => db.getSnapshot(name),
    saveSnapshot: async (input: Parameters<ShopsysDatabase['saveSnapshot']>[0]) => {
      if (diskFailure) throw new Error('disk full')
      const state = persistedAuthState(db.getSnapshot('shopsys-data').payloadJson)
      if (hasConfiguredDesktopAuth(state) && !authorized) throw new Error('يلزم تسجيل الدخول قبل تنفيذ هذه العملية.')
      return db.saveSnapshot(input)
    },
  }
  window.shopsysDesktop = {
    runtime: 'electron', database,
    auth: { authorize: async ({ userId, pin }: { userId: number | null; pin: string }) => {
      authorized = authorizeDesktopIdentity(persistedAuthState(db.getSnapshot('shopsys-data').payloadJson), userId, pin)
      return { ok: authorized }
    } },
    databaseStorage: { getStorageInfo: async () => ({ dbPath: path, defaultDbPath: join(profile, 'shopsys.db'), isCustom: true }) },
  } as unknown as ShopsysDesktopBridge
  try {
    const { FirstRunWizard } = await import('../src/ui/setup/FirstRunWizard.tsx')
    const { useAppStore } = await import('../src/stores/app.store.ts')
    const { useDataStore } = await import('../src/data/repo.ts')
    const { flushPendingDesktopSnapshots } = await import('../src/data/persistentStorage.ts')
    const { useFirstRunCommit } = await import('../src/data/firstRunPersistence.ts')
    await Promise.all([useAppStore.persist.rehydrate(), useDataStore.persist.rehydrate()])
    render(<FirstRunWizard />)
    const select = (value: string) => {
      const el = [...document.querySelectorAll<HTMLSelectElement>('[data-quick-native] select')].find((s) => [...s.options].some((o) => o.value === value))
      expect(el).toBeTruthy(); fireEvent.change(el!, { target: { value } })
    }
    select('EG'); fireEvent.click(screen.getByText('التالي'))
    const { ACTIVITY_TEMPLATES } = await import('../src/core/activities.ts')
    select(ACTIVITY_TEMPLATES[0].id); fireEvent.click(screen.getByText('التالي'))
    fireEvent.click(screen.getByText('التالي'))
    for (const [placeholder, value] of [
      ['مثال: أسواق البركة', 'منشأة تجربة'], ['مثال: محمد عبده', 'مالك تجربة'], ['01012345678', '01000000000'],
      ['name@example.com', 'owner@example.com'], ['مثال: شارع الجمهورية — حي السلام', 'شارع تجربة'],
      ['6 خانات فأكثر', 'Owner@2026'], ['أعد كتابتها', 'Owner@2026'],
    ]) fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } })
    select('القاهرة'); fireEvent.click(screen.getByText('التالي'))
    expect(await screen.findByText(path)).toBeTruthy()
    diskFailure = true
    fireEvent.click(screen.getByText('🚀 ابدأ العمل'))
    expect((await screen.findByRole('alert', {}, { timeout: 15000 })).textContent).toContain('disk full')
    expect(useAppStore.getState().setup.completed).toBe(false)
    diskFailure = false
    fireEvent.click(screen.getByText('🚀 ابدأ العمل'))
    await waitFor(() => expect(useAppStore.getState().setup.completed).toBe(true), { timeout: 15000 })
    await waitFor(() => expect(useFirstRunCommit.getState().pending).toBe(false), { timeout: 15000 })
    await flushPendingDesktopSnapshots()
    const savedSettings = JSON.parse(db.getSnapshot('shopsys-app').payloadJson!).state
    const savedData = JSON.parse(db.getSnapshot('shopsys-data').payloadJson!).state
    expect(savedSettings.companySetup).toMatchObject({ completed: true, shopName: 'منشأة تجربة' })
    expect(savedData.ownerProfile.nameAr).toBe('مالك تجربة')
    expect(authorizeDesktopIdentity(savedData, null, 'Owner@2026')).toBe(true)
    cleanup(); db.close(); open = false
    for (let n = 0; n < 3; n++) {
      expect(resolveDbPathAt(profile).dbPath).toBe(path)
      db = await ShopsysDatabase.open(path); open = true
      expect(JSON.parse(db.getSnapshot('shopsys-app').payloadJson!).state.companySetup.completed).toBe(true)
      expect(authorizeDesktopIdentity(persistedAuthState(db.getSnapshot('shopsys-data').payloadJson), null, 'Owner@2026')).toBe(true)
      db.close(); open = false
    }
    // تحاكي عملية جديدة لا تملك حالة Zustand السابقة أو ذاكرات اللقطات المؤقتة.
    db = await ShopsysDatabase.open(path); open = true; authorized = false
    vi.resetModules()
    const restarted = await import('../src/stores/app.store.ts')
    const restartedData = await import('../src/data/repo.ts')
    await waitFor(() => expect(restarted.useAppStore.persist.hasHydrated()).toBe(true), { timeout: 15000 })
    await waitFor(() => expect(restartedData.useDataStore.persist.hasHydrated()).toBe(true), { timeout: 15000 })
    expect(restarted.useAppStore.getState().setup).toMatchObject({ completed: true, shopName: 'منشأة تجربة' })
    expect(restartedData.useDataStore.getState().ownerProfile.nameAr).toBe('مالك تجربة')
    expect(authorizeDesktopIdentity(persistedAuthState(db.getSnapshot('shopsys-data').payloadJson), null, 'Owner@2026')).toBe(true)
  } finally {
    cleanup(); if (open) db.close(); delete window.shopsysDesktop; vi.unstubAllGlobals(); rmSync(root, { recursive: true, force: true })
  }
})
