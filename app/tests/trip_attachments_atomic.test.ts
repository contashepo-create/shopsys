import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useRawDataStore, type InvoiceAttachmentInput } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState()
const S = () => useRawDataStore.getState()
const attachment: InvoiceAttachmentInput = { name: 'بوليصة', mime: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(400), addedBy: 'المالك' }
const args = () => ({ customerId: null, vehicleId: null, driverId: null, notes: '', input: { fromLoc: 'أ', toLoc: 'ب', qty: 1, unitPriceMinor: 4000, vatPercent: 0, payment: 'cash' as const, containerNumbers: [], expenses: [] } })
beforeEach(() => {
 const setup = { ...app.setup, requireOpenShiftForSales: false, allowNegativeTreasury: true }
 useAppStore.setState({ setup, companySetup: setup })
 useRawDataStore.setState({ ...original, currentUserId: null, activeBranchId: null, branches: [], trips: [], journal: [], documentFiles: [], driverDues: [], custodyTxs: [] })
})
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app) })

describe('مرفقات النقلة في تحديث المستند والقيد', () => {
 it('تنشأ النقلة والقيد ومرفقاتها دفعة حالة واحدة', () => {
  const observed: Array<[number, number, number]> = []
  const unsub = useRawDataStore.subscribe(state => observed.push([state.trips.length, state.journal.length, state.documentFiles.length]))
  try {
   const trip = S().postTrip({ ...args(), attachments: [attachment, { ...attachment, name: 'ثانٍ' }] })
   expect(observed).toEqual([[1, 1, 2]])
   expect(S().documentFiles.map(f => [f.documentKind, f.documentId, f.id])).toEqual([['trip', trip.id, 1], ['trip', trip.id, 2]])
  } finally { unsub() }
 })
 it('يرفض مرفقاً تالفاً قبل إنشاء أي نقلة أو قيد', () => {
  const before = S()
  expect(() => S().postTrip({ ...args(), attachments: [attachment, { ...attachment, name: '' }] })).toThrow(/اسم المستند/)
  expect(S().trips).toBe(before.trips)
  expect(S().journal).toBe(before.journal)
  expect(S().documentFiles).toBe(before.documentFiles)
 })
 it('يرفض مرفقاً تالفاً عند التعديل دون عكس القيد أو تغيير النقلة', () => {
  const trip = S().postTrip({ ...args(), attachments: [attachment] })
  const before = S()
  expect(() => S().updateTrip({ ...args(), tripId: trip.id, attachments: [{ ...attachment, name: '' }] })).toThrow(/اسم المستند/)
  expect(S().trips).toBe(before.trips)
  expect(S().journal).toBe(before.journal)
  expect(S().documentFiles).toBe(before.documentFiles)
 })
 it('يضيف مرفق التعديل مع النقلة والقيد الجديد في تحديث واحد ويبقي المرفق القديم', () => {
  const trip = S().postTrip({ ...args(), attachments: [attachment] })
  const observed: Array<[number, number, number]> = []
  const unsub = useRawDataStore.subscribe(state => observed.push([state.trips.length, state.journal.length, state.documentFiles.length]))
  try {
   S().updateTrip({ ...args(), tripId: trip.id, notes: 'تصحيح', attachments: [{ ...attachment, name: 'تصحيح' }] })
   expect(observed).toHaveLength(1)
   expect(observed[0][0]).toBe(1)
   expect(observed[0][1]).toBeGreaterThan(1)
   expect(observed[0][2]).toBe(2)
   expect(S().documentFiles.map(f => f.documentId)).toEqual([trip.id, trip.id])
  } finally { unsub() }
 })
})
