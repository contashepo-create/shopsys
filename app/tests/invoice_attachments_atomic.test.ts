import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EMPTY_EXTENDED, useRawDataStore, type InvoiceAttachmentInput } from '../src/data/repo.ts'
import { draftFromCategory } from '../src/core/items.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState()
const S = () => useRawDataStore.getState()
const attachment: InvoiceAttachmentInput = { name: 'مستند', mime: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(400), addedBy: 'موظف' }
const purchase = (attachments: InvoiceAttachmentInput[]) => S().postPurchase({ sourceDraftId: 'purchase-attachment', supplierId: 7, date: '2026-01-01', lines: [{ itemId: 1, qty: 1, unitPriceMinor: 1000 }], expenses: [], paidMinor: 0, notes: '', attachments })
const sale = (attachments: InvoiceAttachmentInput[]) => S().postSale({ sourceDraftId: 'sale-attachment', lines: [{ itemId: 1, nameAr: 'صنف', qty: 1, unitPriceMinor: 1500, unitCostMinor: 1000, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false, attachments })

beforeEach(() => {
 const setup = { ...app.setup, taxRegistrationStatus: 'registered' as const, vatPercent: 0, requireOpenShiftForSales: false }
 useAppStore.setState({ setup, companySetup: setup, approvals: { enabled: false, scope: ['purchase', 'sale'], thresholdMinor: 0, approverUserIds: [], autoApprovedUserIds: [] } })
 useRawDataStore.setState({ ...original, currentUserId: null, activeBranchId: null, branches: [], suppliers: [{ ...EMPTY_EXTENDED, id: 7, nameAr: 'مورد', phone: '', active: true }] as never, items: [{ ...draftFromCategory(undefined, 'A'), id: 1, nameAr: 'صنف', costMinor: 1000, priceMinor: 1500, stockQty: 10, isService: false }], purchases: [], sales: [], purchaseReturns: [], saleReturns: [], journal: [], docApprovals: [], documentFiles: [], warehouses: [], serials: [], batches: [], variantStocks: [] })
})
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app) })

describe('مرفقات الفواتير في تحديث الحالة نفسه', () => {
 it.each(['purchase', 'sale'] as const)('تُحفظ مع الفاتورة والقيد ولا تتكرر عند إعادة المحاولة (%s)', kind => {
  const post = kind === 'purchase' ? purchase : sale
  const observations: Array<[number, number, number]> = []
  const unsub = useRawDataStore.subscribe(state => observations.push([kind === 'purchase' ? state.purchases.length : state.sales.length, state.documentFiles.length, state.journal.length]))
  try {
   const invoice = post([attachment, { ...attachment, name: 'ثانٍ' }])
   expect(observations).toEqual([[1, 2, 1]])
   expect(S().documentFiles.map(f => [f.documentKind, f.documentId, f.id])).toEqual([[kind, invoice.id, 1], [kind, invoice.id, 2]])
   expect(post([attachment, { ...attachment, name: 'ثانٍ' }]).id).toBe(invoice.id)
   expect(S().documentFiles).toHaveLength(2)
   expect(() => post([{ ...attachment, name: 'مختلف' }])).toThrow(/تغيّر|تغير/)
  } finally { unsub() }
 })
 it.each(['purchase', 'sale'] as const)('مرفق تالف يمنع الفاتورة والقيد والمخزون (%s)', kind => {
  const post = kind === 'purchase' ? purchase : sale
  const before = S()
  expect(() => post([attachment, { ...attachment, name: '  ' }])).toThrow()
  expect(S().journal).toBe(before.journal)
  expect(S().items).toBe(before.items)
  expect(S().documentFiles).toBe(before.documentFiles)
  expect(S().purchases).toHaveLength(0)
  expect(S().sales).toHaveLength(0)
 })
 it('يرفض مرفقاً تالفاً قبل تسجيل طلب البيع المباشر', () => {
  const payload = JSON.stringify({ sourceDraftId: 'bad', lines: [], attachments: [{ ...attachment, name: '' }] })
  expect(() => S().submitDocForApproval({ kind: 'sale', title: 'بيع', partyName: 'نقدي', amountMinor: 1, payload, requestedBy: null, requestedByName: 'المالك' })).toThrow(/اسم المستند/)
  expect(S().docApprovals).toHaveLength(0)
 })
 it('طلب البيع المباشر من الواجهة يحتفظ بدليل المسودة والمرفق بعد الموافقة', () => {
  const args: Parameters<ReturnType<typeof useRawDataStore.getState>['postSale']>[0] = { sourceDraftId: 'manual-sale', lines: [{ itemId: 1, nameAr: 'صنف', qty: 1, unitPriceMinor: 1500, unitCostMinor: 1000, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false, attachments: [attachment] }
  const request = S().submitDocForApproval({ kind: 'sale', title: 'بيع', partyName: 'نقدي', amountMinor: 1500, payload: JSON.stringify(args), requestedBy: null, requestedByName: 'المالك' })
  S().decideDocApproval(request.id, { status: 'approved', by: null, byName: 'المالك' })
  expect(S().documentFiles).toMatchObject([{ documentKind: 'sale', documentId: S().sales[0].id, dataUrl: attachment.dataUrl }])
  expect(S().postSale(args).id).toBe(S().sales[0].id)
  expect(() => S().postSale({ ...args, attachments: [{ ...attachment, name: 'مختلف' }] })).toThrow(/تغيّر|تغير/)
  expect(S().sales).toHaveLength(1)
  expect(S().documentFiles).toHaveLength(1)
 })
 it.each(['purchase', 'sale'] as const)('المرفق ينتقل مع طلب الاعتماد وينشأ مع الفاتورة عند الموافقة (%s)', kind => {
  useAppStore.setState({ approvals: { enabled: true, scope: [kind], thresholdMinor: 0, approverUserIds: [], autoApprovedUserIds: [] } })
  useRawDataStore.setState({ currentUserId: 5, appUsers: [{ id: 5, nameAr: 'موظف', roleId: 'branch_manager', pinHash: '0'.repeat(64), active: true, branchId: null }] as never })
  const post = kind === 'purchase' ? purchase : sale
  expect(() => post([attachment])).toThrow(/الاعتماد/)
  expect(S().documentFiles).toHaveLength(0)
  const request = S().docApprovals[0]
  useRawDataStore.setState({ currentUserId: null })
  S().decideDocApproval(request.id, { status: 'approved', by: null, byName: 'المالك' })
  const invoice = kind === 'purchase' ? S().purchases[0] : S().sales[0]
  expect(S().documentFiles).toMatchObject([{ documentKind: kind, documentId: invoice.id, name: attachment.name, dataUrl: attachment.dataUrl, addedBy: attachment.addedBy }])
  expect(post([attachment]).id).toBe(invoice.id)
 })
})
