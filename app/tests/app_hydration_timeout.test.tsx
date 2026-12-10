/**
 * 1.0.84 (تحديث طارئ): في سطح المكتب إن لم يكتمل ترطيب المتاجر ولم يُبلَّغ عن سبب
 * خلال دقيقتين، تُعرض رسالة تشرح الحالة مع زر إعادة المحاولة بدل دوّارة تدور أبدًا
 * (بلاغ المالك: «جاري تحميل قاعدة البيانات» بلا نهاية بعد التحديث).
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

vi.mock('../src/data/desktopBridge.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/data/desktopBridge.ts')>()),
  isElectronRuntime: () => true,
  desktopBridge: () => null,
}))
const { default: App } = await import('../src/App.tsx')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { useDataStore } = await import('../src/data/repo.ts')

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

it('بعد دقيقتين بلا ترطيب وبلا خطأ معلن تظهر رسالة تعذّر الفتح مع إعادة المحاولة', async () => {
  vi.spyOn(useAppStore.persist, 'hasHydrated').mockReturnValue(false)
  vi.spyOn(useDataStore.persist, 'hasHydrated').mockReturnValue(false)
  const { container } = render(<App />)
  expect(container.textContent).toMatch(/جارٍ فتح قاعدة البيانات/)
  expect(container.querySelector('[data-hydration-timeout]')).toBeNull()
  await act(async () => { vi.advanceTimersByTime(120_500) })
  expect(container.querySelector('[data-hydration-timeout]')).not.toBeNull()
  expect(container.textContent).toMatch(/تعذّر فتح قاعدة البيانات خلال دقيقتين/)
  expect(container.textContent).toMatch(/إعادة المحاولة/)
})
