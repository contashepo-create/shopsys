import { afterEach, expect, it } from 'vitest'
import { useRawDataStore } from '../src/data/repo.ts'
import { validUserSignature } from '../src/core/userPreferences.ts'
const initial = useRawDataStore.getState()
const image = 'data:image/png;base64,' + 'AAAA'.repeat(30)
afterEach(() => useRawDataStore.setState(initial))
it('يحفظ التوقيع للمستخدم الحالي ويمنع الصور والروابط غير الآمنة', () => {
 useRawDataStore.setState({ currentUserId: null, loggedOut: false, userPrefs: { '3': { signatureImageDataUrl: image } } })
 const store = () => useRawDataStore.getState()
 expect(validUserSignature('https://example.org/image.png')).toBe(false)
 expect(() => store().updateMyPreferences({ signatureImageDataUrl: 'data:image/svg+xml;base64,AAAA' })).toThrow()
 expect(() => store().updateMyPreferences({ signatureImageDataUrl: 'data:image/png;base64,' + 'A'.repeat(600_000) })).toThrow()
 store().updateMyPreferences({ signatureImageDataUrl: image })
 expect(store().userPrefs.owner.signatureImageDataUrl).toBe(image)
 expect(store().userPrefs['3'].signatureImageDataUrl).toBe(image)
 expect(store().auditLog.at(-1)?.title).toContain('توقيع المستخدم')
 store().updateMyPreferences({ signatureImageDataUrl: '' })
 expect(store().userPrefs.owner.signatureImageDataUrl).toBe('')
})
it('لا يُغيَّر التوقيع بعد الخروج أو من مستخدم غير نشط', () => {
 useRawDataStore.setState({ currentUserId: null, loggedOut: true })
 expect(() => useRawDataStore.getState().updateMyPreferences({ signatureImageDataUrl: image })).toThrow(/سجل الدخول/)
 useRawDataStore.setState({ currentUserId: 999999, loggedOut: false, appUsers: [] })
 expect(() => useRawDataStore.getState().updateMyPreferences({ signatureImageDataUrl: image })).toThrow(/سجل الدخول/)
})
it('لكل مستخدم صورته، ولا يغيّر تحديث إحداهما صورة الآخر', () => {
 useRawDataStore.setState({ currentUserId: 1, loggedOut: false, userPrefs: {}, appUsers: [{ id: 1, nameAr: 'أول', active: true }, { id: 2, nameAr: 'ثان', active: true }] as never })
 const other = 'data:image/png;base64,' + 'BBBB'.repeat(30)
 useRawDataStore.getState().updateMyPreferences({ signatureImageDataUrl: image })
 useRawDataStore.setState({ currentUserId: 2 })
 useRawDataStore.getState().updateMyPreferences({ signatureImageDataUrl: other })
 expect(useRawDataStore.getState().userPrefs['1'].signatureImageDataUrl).toBe(image)
 expect(useRawDataStore.getState().userPrefs['2'].signatureImageDataUrl).toBe(other)
})
