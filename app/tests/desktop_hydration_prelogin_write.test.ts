/**
 * 1.0.84 (تحديث طارئ) — بلاغ المالك: بعد التحديث من 1.0.79 إلى 1.0.82 يبقى التطبيق على
 * «جارٍ فتح قاعدة البيانات…» ولا تظهر صفحة الدخول، ويسجّل main.log:
 * `database:saveSnapshot: Error: يلزم تسجيل الدخول قبل تنفيذ هذه العملية.`
 *
 * السبب: لقطة قديمة (version 25) تُرحَّل إلى الإصدار الجديد، وzustand يكتب اللقطة المهاجَرة
 * فورًا بعد الترحيل — قبل الدخول — والعملية الرئيسية ترفض الكتابة بلا جلسة، فيُسقط
 * الرفضُ الترطيب كله (hasHydrated لا تصبح true أبدًا) بلا رسالة.
 * الإصلاح: كتابة ما قبل الجلسة تُؤجَّل وتُكتب بعد نجاح الدخول؛ وفشل الترطيب يُعلَن لشاشة الاسترداد.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createStore } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

const fake = vi.hoisted(() => ({
  authorized: false,
  saved: [] as { storeName: string; revision: number; payloadJson: string }[],
  snapshots: {} as Record<string, { storeName: string; revision: number; payloadJson: string | null; updatedAt: string | null }>,
  failNextSaveWith: null as string | null,
}))
vi.mock('../src/data/desktopBridge.ts', () => {
  // الكائن نفسه في كل مرة: مخزن persistentStorage يُخزَّن مؤقتًا بهوية الجسر
  const database = {
      getSnapshot: async (storeName: string) => {
        const snapshot = fake.snapshots[storeName]
        if (!snapshot) return { storeName, revision: 0, payloadJson: null, updatedAt: null }
        return snapshot
      },
      saveSnapshot: async (input: { storeName: string; expectedRevision: number; payloadJson: string }) => {
        // حارس العملية الرئيسية: requireAuthorizedWebContents — الكتابة بلا جلسة مرفوضة
        if (!fake.authorized) throw new Error("Error invoking remote method 'database:saveSnapshot': Error: يلزم تسجيل الدخول قبل تنفيذ هذه العملية.")
        if (fake.failNextSaveWith) { const message = fake.failNextSaveWith; fake.failNextSaveWith = null; throw new Error(message) }
        const current = fake.snapshots[input.storeName]
        if ((current?.revision ?? 0) !== input.expectedRevision) throw new Error('تعارض مراجعة اللقطة — أعد القراءة')
        const revision = (current?.revision ?? 0) + 1
        fake.snapshots[input.storeName] = { storeName: input.storeName, revision, payloadJson: input.payloadJson, updatedAt: new Date().toISOString() }
        fake.saved.push({ storeName: input.storeName, revision, payloadJson: input.payloadJson })
        return { revision, replayed: false }
      },
      deleteSnapshot: async (input: { storeName: string; expectedRevision: number }) => {
        const revision = (fake.snapshots[input.storeName]?.revision ?? 0) + 1
        fake.snapshots[input.storeName] = { storeName: input.storeName, revision, payloadJson: null, updatedAt: null }
        return { revision, updatedAt: new Date().toISOString() }
      },
  }
  return { desktopBridge: () => ({ database }) }
})
import { appStorage, desktopStorageFailure, flushPendingDesktopSnapshots, isUnauthorizedWriteError, refreshDesktopSnapshot, reportHydrationFailure } from '../src/data/persistentStorage.ts'
import { markSessionAuthenticated } from '../src/data/sessionAuth.ts'

type Legacy = { count: number; migrated?: boolean }
const OLD_VERSION = 25, NEW_VERSION = 27

function legacySnapshot() {
  // لقطة بحسب تنسيق createJSONStorage: { state, version }
  return JSON.stringify({ state: { count: 7 }, version: OLD_VERSION })
}

async function hydrateStore(onRehydrateStorage?: () => (state: Legacy | undefined, error: unknown) => void) {
  // مخزن سطح المكتب مشترك بين الاختبارات (مخزَّن مؤقتًا بهوية الجسر): نبدأ كل اختبار من لقطة نظيفة
  await appStorage().getItem('shopsys-data') // يمحو فشل قراءة سابق من الاختبار الذي قبل
  await appStorage().removeItem('shopsys-data')
  fake.snapshots['shopsys-data'] = { storeName: 'shopsys-data', revision: 3, payloadJson: legacySnapshot(), updatedAt: null }
  await refreshDesktopSnapshot('shopsys-data')
  const storage = createJSONStorage(appStorage)
  const store = createStore<Legacy>()(persist(
    () => ({ count: 0 }),
    {
      name: 'shopsys-data',
      version: NEW_VERSION,
      storage,
      migrate: (persisted) => ({ ...(persisted as Legacy), migrated: true }),
      ...(onRehydrateStorage ? { onRehydrateStorage } : {}),
    },
  ))
  await store.persist.rehydrate()
  // ندع سلاسل then بعد إعادة الترطيب تنتهي قبل القراءة
  await new Promise((resolve) => setTimeout(resolve, 20))
  return store
}

beforeEach(() => {
  fake.authorized = false
  fake.saved = []
  fake.snapshots = {}
  fake.failNextSaveWith = null
  sessionStorage.setItem('tahakam-session-authenticated', '')
})
afterEach(() => { vi.restoreAllMocks() })

it('بعد ترحيل لقطة قديمة: الترطيب يكتمل قبل الدخول (صفحة الدخول تظهر) والكتابة مؤجَّلة لا مسقَطة', async () => {
  const store = await hydrateStore()
  // قبل الإصلاح: كان الرفض يُسقط السلسلة وتبقى hasHydrated() false إلى الأبد
  expect(store.persist.hasHydrated()).toBe(true)
  expect(store.getState()).toMatchObject({ count: 7, migrated: true })
  // الكتابة ما قبل الجلسة لم تصل إلى العملية الرئيسية ولم تُفقد
  expect(fake.saved).toHaveLength(0)
  expect(desktopStorageFailure()).toBeNull()
  expect(isUnauthorizedWriteError(new Error('يلزم تسجيل الدخول قبل تنفيذ هذه العملية.'))).toBe(true)
  expect(isUnauthorizedWriteError(new Error('تعارض مراجعة اللقطة'))).toBe(false)
})

it('بعد نجاح الدخول تُكتب آخر لقطة مؤجَّلة مرة واحدة بالإصدار الجديد', async () => {
  const store = await hydrateStore()
  expect(fake.saved).toHaveLength(0)
  fake.authorized = true // session:authorize نجحت في العملية الرئيسية
  markSessionAuthenticated()
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(fake.saved).toHaveLength(1)
  expect(fake.saved[0].storeName).toBe('shopsys-data')
  expect(fake.saved[0].revision).toBe(4)
  expect(JSON.parse(fake.saved[0].payloadJson)).toMatchObject({ state: { count: 7, migrated: true }, version: NEW_VERSION })
  // الكتابة التالية بعد الدخول تمر مباشرة
  store.setState({ count: 8 })
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(fake.saved).toHaveLength(2)
  expect(JSON.parse(fake.saved[1].payloadJson).state.count).toBe(8)
})

it('لوحة مؤجَّلة تُستبدل بأحدث منها قبل الدخول؛ وبعد الدخول تُكتب الأحدث فقط', async () => {
  const store = await hydrateStore()
  store.setState({ count: 9 }) // ما زلنا بلا جلسة: تُؤجَّل وتحل محل المهاجَرة
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(fake.saved).toHaveLength(0)
  fake.authorized = true
  markSessionAuthenticated()
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(fake.saved).toHaveLength(1)
  expect(JSON.parse(fake.saved[0].payloadJson).state.count).toBe(9)
})

it('إعادة الدخول بعد إلغاء الجلسة (خروج ثم دخول) تكتب اللقطة المؤجَّلة من جديد', async () => {
  const store = await hydrateStore()
  fake.authorized = true
  markSessionAuthenticated()
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(fake.saved).toHaveLength(1)
  // خروج: العملية الرئيسية تلغي التفويض؛ تعديل جديد يُؤجَّل حتى الدخول التالي
  fake.authorized = false
  store.setState({ count: 11 })
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(fake.saved).toHaveLength(1)
  fake.authorized = true // دخول جديد: العملية الرئيسية تعتمد الجلسة من جديد
  markSessionAuthenticated()
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(fake.saved).toHaveLength(2)
  expect(JSON.parse(fake.saved[1].payloadJson).state.count).toBe(11)
})

it('خطأ ترحيل يُعلَن لشاشة الاسترداد (لا انتظار لا نهائي) ويمنع الكتابة فوق البيانات', async () => {
  const store = await hydrateStore(() => (state, error) => {
    if (error && state === undefined) reportHydrationFailure('shopsys-data', error)
  })
  expect(store.persist.hasHydrated()).toBe(true)
  // نحاكي فشل ترحيل في مخزن آخر: الترحيل يرمي
  fake.snapshots['shopsys-data'] = { storeName: 'shopsys-data', revision: 5, payloadJson: legacySnapshot(), updatedAt: null }
  const storage = createJSONStorage(appStorage)
  const broken = createStore<Legacy>()(persist(() => ({ count: 0 }), {
    name: 'shopsys-data', version: NEW_VERSION + 1, storage,
    migrate: () => { throw new Error('بيانات إصدار قديم غير قابلة للترحيل') },
    onRehydrateStorage: () => (state, error) => { if (error && state === undefined) reportHydrationFailure('shopsys-data', error) },
  }))
  await broken.persist.rehydrate()
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(broken.persist.hasHydrated()).toBe(false)
  expect(desktopStorageFailure()).toMatch(/غير قابلة للترحيل/)
  // والكتابة فوق متجر لم يُحمَّل ممنوعة
  await expect(appStorage().setItem('shopsys-data', '{"state":{"count":1},"version":99}')).rejects.toThrow(/لم تُحمَّل بيانات/)
})

it('خطأ كتابة غير متعلق بالجلسة بعد الدخول يُعلَن ولا يُبتلع', async () => {
  const store = await hydrateStore()
  fake.authorized = true
  markSessionAuthenticated()
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(fake.saved).toHaveLength(1)
  fake.failNextSaveWith = 'قاعدة البيانات للقراءة فقط'
  void Promise.resolve(store.setState({ count: 12 })).catch(() => undefined)
  await new Promise((resolve) => setTimeout(resolve, 40))
  expect(fake.saved).toHaveLength(1)
  // التصريف قبل الإغلاق يعلن فشل الكتابة بدل تأكيد حفظ غير صحيح
  await expect(flushPendingDesktopSnapshots('shopsys-data')).rejects.toThrow(/للقراءة فقط/)
})
