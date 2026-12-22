import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { assertProjectFinancialHistoryPreserved as guard } from '../src/core/projectFinancialHistoryGuard.ts'
import { isValidProjectExtractCreditEvidence, planProjectExtractCreditEvidence } from '../src/core/projectExtractCreditEvidence.ts'
import { mergeConcurrentSnapshots, newJournalEntries } from '../src/data/persistentStorage.ts'

const initial = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const asKingdom = (countryCode: 'SA' | 'EG') => {
  const setup = { ...app.setup, completed: true, countryCode, activityId: 'contracting' as const, modules: ['contracting'] as never[], taxRegistrationStatus: 'registered' as const, vatPercent: 15, allowNegativeTreasury: true }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
}
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 5, 12))
  asKingdom('SA')
  useRawDataStore.setState({ ...initial, currentUserId: null, activeBranchId: null, branches: [], customers: [], projects: [], boqItems: [], projectExtracts: [], retentionReleases: [], projectSurveys: [], projectExtractDrafts: [], projectCloseouts: [], clientAdvances: [], journal: [], sales: [], saleReturns: [], vouchers: [], clientSettlements: [], changeOrders: [], paymentTerminals: [], paymentTerminalTransactions: [], treasuries: [{ code: '1101', nameAr: 'الخزينة', kind: 'cash', isDefault: true }] })
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل', phone: '', creditLimitMinor: 0, notes: '' })
})
afterEach(() => { useRawDataStore.setState(initial); useAppStore.setState(app); vi.useRealTimers() })
function setup(payment: 'cash' | 'credit' = 'credit', vatPercent = 15) {
  const project = S().addProject({ nameAr: 'مشروع', clientId: S().customers[0].id, clientName: 'عميل', contractValueMinor: 10000, retentionPercent: 0, startDate: '2025-01-01', notes: '' })
  const item = S().addBoqItem({ projectId: project.id, code: '1', descriptionAr: 'أعمال', unit: 'م', qty: 100, unitPriceMinor: 100 })
  const extract = S().addProjectExtract({ projectId: project.id, description: 'أعمال', payment, vatPercent, treasury: '1101', extractQtyLines: [{ boqItemId: item.id, cumulativeQty: 100 }] })
  return { project, item, extract }
}
/** 40 وحدة من 100 ⇒ أعمال 4000 · ضريبة 600 (عند 15٪) · مبلغ 4600 */
const args = (extractId: number, boqItemId: number, qty = 40) => ({ extractId, quantities: [{ boqItemId, qty }], amountMinor: vatAmount(qty), mode: 'customer_credit' as const, reason: 'رفض أعمال' })
const vatAmount = (qty: number) => qty * 115
const snap = () => JSON.parse(JSON.stringify((() => { const s = S(); return { projects: s.projects, boqItems: s.boqItems, customers: s.customers, projectExtracts: s.projectExtracts, retentionReleases: s.retentionReleases, clientAdvances: s.clientAdvances, journal: s.journal, sales: s.sales, saleReturns: s.saleReturns, vouchers: s.vouchers, clientSettlements: s.clientSettlements, changeOrders: s.changeOrders, paymentTerminals: s.paymentTerminals, paymentTerminalTransactions: s.paymentTerminalTransactions, treasuries: s.treasuries } })())) as Record<string, unknown>
const wrap = (state: object) => JSON.stringify({ state })

it('السعودية: إشعار يعكس ضريبة مخرجات بلا مرجع الإشعار الضريبي يُرفض بلا أثر (لا قيد ولا تغيير)', () => {
  const { item, extract } = setup()
  const before = S()
  expect(() => S().refundProjectExtract(args(extract.id, item.id))).toThrow(/مرجع الإشعار الضريبي/)
  expect(() => S().refundProjectExtract({ ...args(extract.id, item.id), evidence: { taxNoticeReference: '   ' } })).toThrow(/مرجع الإشعار الضريبي/)
  expect(S().journal).toBe(before.journal); expect(S().projectExtracts).toBe(before.projectExtracts)
})

it('السعودية: الرد النقدي بلا دليل تسوية يُرفض، ومرجع رد الماكينة يُعدّ دليلاً حين لا يُذكر غيره (نموذج التخطيط)', () => {
  const { item, extract } = setup('cash')
  const before = S()
  expect(() => S().refundProjectExtract({ ...args(extract.id, item.id), mode: 'cash', treasury: '1101', evidence: { taxNoticeReference: 'CN-20' } })).toThrow(/دليل التسوية/)
  expect(S().journal).toBe(before.journal)
  expect(planProjectExtractCreditEvidence({ taxShareMinor: 600, mode: 'cash', required: true, evidence: { taxNoticeReference: 'CN-20' }, terminalProviderReference: ' REF-9 ' })).toEqual({ version: 1, taxNoticeReference: 'CN-20', originalDocumentReference: null, settlementReference: 'REF-9' })
  expect(planProjectExtractCreditEvidence({ taxShareMinor: 0, mode: 'customer_credit', required: true, evidence: null })).toEqual({ version: 1, taxNoticeReference: null, originalDocumentReference: null, settlementReference: null })
})

it('السعودية: إشعار «على حساب العميل» بمرجع ضريبي ومستند أصلي يُحفظ دليله مع القيد ويقلل الذمة', () => {
  const { project, item, extract } = setup()
  expect(S().getCustomerBalance(S().customers[0].id)).toBe(11500)
  const credit = S().refundProjectExtract({ ...args(extract.id, item.id), evidence: { taxNoticeReference: ' CN-12 ', originalDocumentReference: 'INV-7', settlementReference: '   ' } })
  expect(credit.refunds![0]).toMatchObject({ amountMinor: 4600, taxShareMinor: 600, grossMinor: 4000, retentionMinor: 0, mode: 'customer_credit', approvedBy: 'المالك' })
  expect(credit.refunds![0].evidence).toEqual({ version: 1, taxNoticeReference: 'CN-12', originalDocumentReference: 'INV-7', settlementReference: null })
  const entry = S().journal.find(row => row.id === credit.refunds![0].journalEntryId)!
  expect(entry.description).toContain('إشعار CN-12')
  expect(entry.sourceType).toBe('project_extract')
  expect(entry.lines).toEqual(expect.arrayContaining([expect.objectContaining({ accountCode: '4102', debit: 4000 }), expect.objectContaining({ accountCode: '2102', debit: 600 }), expect.objectContaining({ accountCode: '1104', credit: 4600 })]))
  expect(S().getCustomerBalance(S().customers[0].id)).toBe(6900)
  expect(S().getProjectProfit(project.id).extractedMinor).toBe(6000)
  expect(() => S().assertProjectExtractRefunds(project.id)).not.toThrow()
  expect(isValidProjectExtractCreditEvidence(credit.refunds![0].evidence, 600, 'customer_credit')).toBe(true)
})

it('السعودية: الرد النقدي بمرجح ضريبي ودليل تحويل يعكس الخزينة ويحفظ دليل التسوية', () => {
  const { project, item, extract } = setup('cash')
  const before = bal('1101')
  const credit = S().refundProjectExtract({ ...args(extract.id, item.id), mode: 'cash', treasury: '1101', evidence: { taxNoticeReference: 'CN-13', settlementReference: 'TRF-77' } })
  expect(credit.refunds![0].evidence).toEqual({ version: 1, taxNoticeReference: 'CN-13', originalDocumentReference: null, settlementReference: 'TRF-77' })
  const entry = S().journal.find(row => row.id === credit.refunds![0].journalEntryId)!
  expect(entry.lines).toEqual(expect.arrayContaining([expect.objectContaining({ accountCode: '1101', credit: 4600 }), expect.objectContaining({ accountCode: '2102', debit: 600 })]))
  expect(bal('1101')).toBe(before - 4600)
  expect(() => S().assertProjectExtractRefunds(project.id)).not.toThrow()
})

it('مرجع ضريبي لإشعار لا يعكس ضريبة يُرفض في السعودية وخارجها، والمرجع الطويل يُرفض', () => {
  const { item, extract } = setup('credit', 0)
  expect(extract.totals.vatMinor).toBe(0)
  const before = S()
  expect(() => S().refundProjectExtract({ ...args(extract.id, item.id), amountMinor: 4000, evidence: { taxNoticeReference: 'CN-1' } })).toThrow(/لا يعكس ضريبة/)
  asKingdom('EG')
  expect(() => S().refundProjectExtract({ ...args(extract.id, item.id), amountMinor: 4000, evidence: { taxNoticeReference: 'CN-1' } })).toThrow(/لا يعكس ضريبة/)
  expect(() => S().refundProjectExtract({ ...args(extract.id, item.id), amountMinor: 4000, evidence: { originalDocumentReference: 'x'.repeat(241) } })).toThrow(/طويل جداً/)
  expect(S().journal).toBe(before.journal)
  // بلا ضريبة: الإشعار يُقبل بدليل بلا مرجع ضريبي (السعودية)
  asKingdom('SA')
  const credit = S().refundProjectExtract({ ...args(extract.id, item.id), amountMinor: 4000 })
  expect(credit.refunds![0].evidence).toEqual({ version: 1, taxNoticeReference: null, originalDocumentReference: null, settlementReference: null })
})

it('خارج السعودية: الدليل اختياري لكنه يُحفظ ويُدقق إن وُجد، ولا تُختلق قيم', () => {
  asKingdom('EG')
  const { item, extract } = setup()
  const credit = S().refundProjectExtract({ ...args(extract.id, item.id), evidence: { taxNoticeReference: 'CN-EG-1' } })
  expect(credit.refunds![0].evidence).toEqual({ version: 1, taxNoticeReference: 'CN-EG-1', originalDocumentReference: null, settlementReference: null })
  const credit2 = S().refundProjectExtract(args(extract.id, item.id, 20))
  expect(credit2.refunds![1].evidence).toEqual({ version: 1, taxNoticeReference: null, originalDocumentReference: null, settlementReference: null })
  expect(() => S().refundProjectExtract({ ...args(extract.id, item.id, 10), evidence: { taxNoticeReference: 5 } as never })).toThrow(/غير صالح/)
})

it('حارس التاريخ المالي: الحفظ بعد إشعار موثق يمر، وإسقاط الدليل أو مناقضته يُرفض', () => {
  const { item, extract } = setup()
  const base = snap()
  const credit = S().refundProjectExtract({ ...args(extract.id, item.id), evidence: { taxNoticeReference: 'CN-30', settlementReference: null } })
  const next = snap()
  expect(() => guard(base, next)).not.toThrow()
  expect(newJournalEntries(wrap(next), wrap(base))).toHaveLength(1)
  const dropped = structuredClone(next) as { projectExtracts: { refunds: Record<string, unknown>[] }[] }
  delete dropped.projectExtracts[0].refunds[0].evidence
  expect(() => guard(next, dropped)).toThrow(/تسقط أو تغيّر دليل إشعار مستخلص/)
  const edited = structuredClone(next) as { projectExtracts: { refunds: Record<string, unknown>[] }[] }
  edited.projectExtracts[0].refunds[0] = { ...edited.projectExtracts[0].refunds[0], evidence: { version: 1, taxNoticeReference: 'CN-99', originalDocumentReference: null, settlementReference: null } }
  expect(() => guard(next, edited)).toThrow(/تسقط أو تغيّر دليل إشعار مستخلص/)
  // إشعار جديد محقون بدليل يناقض قيمته (مرجع ضريبي لإشعار بلا ضريبة) يُرفض حتى لو كانت المجاميع متسقة
  const injected = structuredClone(next) as { projectExtracts: { refunds: Record<string, unknown>[]; refundedMinor: number; refundedTaxMinor: number }[] }
  injected.projectExtracts[0].refunds = [...injected.projectExtracts[0].refunds, { ...credit.refunds![0], journalEntryId: 999, amountMinor: 1000, taxShareMinor: 0, evidence: { version: 1, taxNoticeReference: 'CN-BAD', originalDocumentReference: null, settlementReference: null } }]
  injected.projectExtracts[0].refundedMinor += 1000
  expect(() => guard(next, injected)).toThrow(/لا يتسق/)
  const merged = JSON.parse(mergeConcurrentSnapshots(wrap(base), wrap(next), wrap({ ...base, prefs: { theme: 'dark' } })))
  expect(merged.state.projectExtracts[0].refunds[0].evidence.taxNoticeReference).toBe('CN-30')
})

it('مدقق السلامة يرفض دليل إشعار محفوظاً بنسخة أو قيم غير سليمة عند القراءة', () => {
  const { project, item, extract } = setup()
  const credit = S().refundProjectExtract({ ...args(extract.id, item.id), evidence: { taxNoticeReference: 'CN-40' } })
  const originals = S().projectExtracts
  expect(() => S().getCustomerBalance(S().customers[0].id)).not.toThrow()
  useRawDataStore.setState({ projectExtracts: originals.map(row => ({ ...row, refunds: row.refunds?.map(r => ({ ...r, evidence: { ...(r.evidence ?? {}), version: 2 } })) })) as never })
  expect(() => S().assertProjectExtractRefunds(project.id)).toThrow(/إشعارات المستخلص/)
  useRawDataStore.setState({ projectExtracts: originals.map(row => ({ ...row, refunds: row.refunds?.map(r => ({ ...r, evidence: { version: 1, taxNoticeReference: null, originalDocumentReference: null, settlementReference: null } })) })) })
  expect(() => S().assertProjectExtractRefunds(project.id)).not.toThrow()
  expect(credit.refunds![0].evidence?.taxNoticeReference).toBe('CN-40')
})

function bal(code: string) { let v = 0; for (const e of S().journal) for (const l of e.lines) if (l.accountCode === code) v += l.debit - l.credit; return v }
