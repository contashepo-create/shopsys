import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import { readDbLocationAt, resolveDbPathAt, setCustomDbPathAt } from '../desktop/dbLocation.ts'
import { hasConfiguredDesktopAuth, persistedAuthState, authorizeDesktopIdentity, verifyDesktopPin } from '../desktop/sessionAuthorization.ts'
import { hashPin } from '../src/core/audit.ts'
import type { DesktopDatabaseBridge } from '../src/data/desktopBridge.ts'

const fake = vi.hoisted(() => ({ bridge: null as null | { database: DesktopDatabaseBridge; auth: { authorize: (input: { userId: number | null; pin: string }) => Promise<{ ok: boolean }> } } }))
vi.mock('../src/data/desktopBridge.ts', () => ({ desktopBridge: () => fake.bridge, isElectronRuntime: () => true }))
import { appStorage, settingsAppStorage } from '../src/data/persistentStorage.ts'
import { authorizeSession } from '../src/data/sessionAuth.ts'
import { verifyFirstRunPersistence } from '../src/data/firstRunPersistence.ts'

const dirs: string[] = []
afterEach(() => { fake.bridge = null; localStorage.clear(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe('تثبيت جديد: حفظ التسجيل قبل إظهار البرنامج', () => {
  it.each([false, true])('يعيد فتح نفس بيانات المالك والمنشأة ثلاث مرات، مسار مخصص=%s', async (custom) => {
    const root = mkdtempSync(join(tmpdir(), 'first-run-')); dirs.push(root)
    const profile = join(root, 'profile'); mkdirSync(profile)
    if (custom) { const folder = join(root, 'C-data'); mkdirSync(folder); setCustomDbPathAt(profile, join(folder, 'shopsys.db')) }
    const path = resolveDbPathAt(profile).dbPath
    let db = await ShopsysDatabase.open(path)
    let authorized = false
    let diskFailure = false
    const database = {
      getSnapshot: async (name: string) => db.getSnapshot(name),
      saveSnapshot: async (input: Parameters<ShopsysDatabase['saveSnapshot']>[0]) => {
        if (diskFailure) throw new Error('disk full')
        const state = persistedAuthState(db.getSnapshot('shopsys-data').payloadJson)
        if (hasConfiguredDesktopAuth(state) && !authorized) throw new Error('يلزم تسجيل الدخول قبل تنفيذ هذه العملية.')
        return db.saveSnapshot(input)
      },
    } as unknown as DesktopDatabaseBridge
    fake.bridge = { database, auth: { authorize: async ({ userId, pin }) => {
      const state = persistedAuthState(db.getSnapshot('shopsys-data').payloadJson)
      authorized = authorizeDesktopIdentity(state, userId, pin)
      return { ok: authorized }
    } } }
    const data = createStore<{ ownerPinHash: string; ownerProfile: { nameAr: string } }>()(persist(
      () => ({ ownerPinHash: '', ownerProfile: { nameAr: '' } }), { name: 'shopsys-data', storage: createJSONStorage(appStorage), skipHydration: true },
    ))
    const settings = createStore<{ companySetup: { completed: boolean; shopName: string } }>()(persist(
      () => ({ companySetup: { completed: false as boolean, shopName: '' } }), { name: 'shopsys-app', storage: createJSONStorage(settingsAppStorage), skipHydration: true },
    ))
    await data.persist.rehydrate(); await settings.persist.rehydrate()
    await authorizeSession(null, '123456')
    const hash = await hashPin('123456')
    diskFailure = true
    await expect(Promise.resolve(appStorage().setItem('shopsys-data', JSON.stringify({ state: { ownerPinHash: hash } })))).rejects.toThrow('disk full')
    expect(db.getSnapshot('shopsys-data').payloadJson).toBeNull()
    diskFailure = false
    data.setState({ ownerPinHash: hash, ownerProfile: { nameAr: 'مالك تجريبي' } })
    await verifyFirstRunPersistence('shopsys-data', (s) => s.ownerPinHash === hash)
    await expect(verifyFirstRunPersistence('shopsys-data', () => false)).rejects.toThrow('لم يُؤكّد حفظ')
    settings.setState({ companySetup: { completed: true, shopName: 'منشأة تجريبية' } })
    await verifyFirstRunPersistence('shopsys-app', (s) => (s.companySetup as { completed: boolean }).completed)
    db.close()
    for (let i = 0; i < 3; i++) {
      expect(resolveDbPathAt(profile).dbPath).toBe(path)
      if (custom) expect(readDbLocationAt(profile).customDbPath).toBe(path)
      db = await ShopsysDatabase.open(path)
      const owner = JSON.parse(db.getSnapshot('shopsys-data').payloadJson!).state
      expect(owner.ownerProfile.nameAr).toBe('مالك تجريبي')
      expect(verifyDesktopPin('123456', owner.ownerPinHash)).toBe(true)
      expect(verifyDesktopPin('654321', owner.ownerPinHash)).toBe(false)
      expect(JSON.parse(db.getSnapshot('shopsys-app').payloadJson!).state.companySetup).toEqual({ completed: true, shopName: 'منشأة تجريبية' })
      db.close()
    }
  })
})
