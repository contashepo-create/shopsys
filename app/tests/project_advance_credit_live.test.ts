/**
 * 1.0.82 (د2) — المقدمة المعادة الموجبة داخل إشعار المستخلص: مسار تشغيلي.
 * القرار: استرداد الدفعة يُعاد «بطلب صريح» داخل الإشعار مع اقتراح محسوب قابل للتعديل ضمن حدود
 * (min/max من نموذج التوزيع المعكوس). القيد: 2109 دائنًا بالمعاد بدل الذمة/الخزينة؛ رصيد الدفعة
 * المسترد (وحصته الضريبية) يُخفَّض؛ النسخة 3 تُدقق بتوزيع معكوس وإعادة تشغيل FIFO قبل الكتابة
 * وعند كل قراءة لاحقة؛ الكشف والتقارير تعرض أثر العميل = الإشعار − المعاد.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { vatReport } from '../src/core/financialReports.ts'
import { mergeConcurrentSnapshots } from '../src/data/persistentStorage.ts'
import { assertProjectFinancialHistoryPreserved } from '../src/core/projectFinancialHistoryGuard.ts'
import { assertAdvanceRecoveryBasis } from '../src/core/projectAdvanceRecovery.ts'
import type { ProjectAdvanceTaxFact } from '../src/core/projectAdvanceTax.ts'

const initial = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const period = { from: '2026-01-01', to: '2026-12-31' }
const taxed: ProjectAdvanceTaxFact = { percent: 15, inclusive: true, documentKind: 'advance_tax_invoice', documentReference: 'VAT-ADV-100', issuedDate: '2026-11-10', basis: '' }
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 15, 12))
  const setup = { ...app.setup, completed: true, activityId: 'contracting' as const, countryCode: 'SA', taxRegistrationStatus: 'registered' as const, vatPercent: 15, allowNegativeTreasury: true }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({ ...initial, currentUserId: null, activeBranchId: null, branches: [], customers: [], projects: [], boqItems: [], projectExtracts: [], retentionReleases: [], projectSurveys: [], projectExtractDrafts: [], projectCloseouts: [], clientAdvances: [], clientAdvanceRefunds: [], clientSettlements: [], projectFinalSettlements: [], journal: [], sales: [], saleReturns: [], vouchers: [], projectCosts: [], auditLog: [] } as never)
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'جهة', phone: '', creditLimitMinor: 0, notes: '' })
})
afterEach(() => { useRawDataStore.setState(initial); useAppStore.setState(app); vi.useRealTimers() })

/** مشروع 100,000 · دفعة خاضعة 11,500 (صافي 10,000 + ضريبة 1,500) · مستخلصان باسترداد 5,000 ثم 3,000 */
function setup() {
  const project = S().addProject({ nameAr: 'مشروع', clientId: S().customers[0].id, clientName: 'جهة', contractValueMinor: 100_000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
  const item = S().addBoqItem({ projectId: project.id, code: '1', descriptionAr: 'أعمال', unit: 'م', qty: 100, unitPriceMinor: 1000 })
  S().receiveClientAdvance({ projectId: project.id, amountMinor: 11_500, treasury: '1101', confirmed: true, taxFact: taxed })
  const first = S().addProjectExtract({ projectId: project.id, description: 'أعمال 1', payment: 'credit', vatPercent: 15, advanceRecoveryMinor: 5_000, extractQtyLines: [{ boqItemId: item.id, cumulativeQty: 20 }] })
  const second = S().addProjectExtract({ projectId: project.id, description: 'أعمال 2', payment: 'credit', vatPercent: 15, advanceRecoveryMinor: 3_000, extractQtyLines: [{ boqItemId: item.id, cumulativeQty: 40 }] })
  return { project, item, first, second, advance: S().clientAdvances[0] }
}
type NoticeArgs = Parameters<ReturnType<typeof S>['refundProjectExtract']>[0]
const notice = (extractId: number, boqItemId: number, qty: number, restoredAdvanceMinor: number, extra: Partial<NoticeArgs> = {}): NoticeArgs =>
  ({ extractId, quantities: [{ boqItemId, qty }], amountMinor: qty * 1_150, mode: 'customer_credit', reason: 'رفض أعمال', restoredAdvanceMinor, evidence: { taxNoticeReference: 'CN-501' }, ...extra }) as NoticeArgs
const line = (entryId: number, code: string) => S().journal.find((row) => row.id === entryId)!.lines.filter((row) => row.accountCode === code).reduce((sum, row) => sum + row.credit - row.debit, 0)

it('الموجب ضمن الحدود: 2109 دائنًا بالمعاد، رصيد الدفعة وحصته الضريبية يُخفَّضان، والكشف يطابق قيد 1104', () => {
  const { project, item, second, advance } = setup()
  expect(advance.recoveredMinor).toBe(8_000); expect(advance.recoveredVatMinor).toBe(1_043) // 652 + 391
  const balanceBefore = S().getCustomerBalance(S().customers[0].id)
  expect(balanceBefore).toBe(23_000 - 5_000 + 23_000 - 3_000)
  const refunded = S().refundProjectExtract(notice(second.id, item.id, 5, 2_000))
  expect(refunded.quantityCreditVersion).toBe(3)
  expect(refunded.refunds!.at(-1)).toMatchObject({ amountMinor: 5_750, restoredAdvanceMinor: 2_000, restoredAdvanceAllocations: [{ advanceId: advance.id, journalEntryId: advance.journalEntryId, amountMinor: 2_000, vatMinor: 260 }] })
  // رصيد الدفعة: 8,000 ⇐ 6,000 والحصة الضريبية 1,043 ⇐ 783 (حصة الجزء الأخير 2,000 = round(8000×1500/11500) − round(6000×1500/11500) = 1043 − 783)
  expect(S().clientAdvances[0]).toMatchObject({ recoveredMinor: 6_000, recoveredVatMinor: 783 })
  expect(S().getAdvanceBalance(project.id)).toBe(5_500)
  const entryId = refunded.refunds!.at(-1)!.journalEntryId
  // المعاد يعود بتكوينه عند القبض: 2109 دائن 1,740 (صافي 2,000) + 2102 دائن 260 (حصته)؛ و2102 مدين 750 (ضريبة الإشعار)
  expect(line(entryId, '2109')).toBe(1_740); expect(line(entryId, '1104')).toBe(3_750); expect(line(entryId, '4102')).toBe(-5_000); expect(line(entryId, '2102')).toBe(260 - 750)
  // تقرير الضريبة: ضريبة الأعمال 5,250 (35,000 × 15٪) + ضريبة المقدمة غير المستردة 717 (1,500 − 783) = 5,967 — لا ينقص بالحصة المعادة
  expect(vatReport(S().journal, period).outputVatMinor).toBe(5_967)
  // الكشف والتقارير: أثر العميل = 5,750 − 2,000 = 3,750 (لا 5,750)؛ الفاتورة المفتوحة: المستحق 20,000 (بعد الاسترداد 3,000) والمسدد 3,750
  expect(S().getCustomerBalance(S().customers[0].id)).toBe(balanceBefore - 3_750)
  expect(S().getOpenClientInvoices(S().customers[0].id).find((row) => row.docKey === `extract:${second.id}`)).toMatchObject({ dueMinor: 20_000, settledMinor: 3_750 })
  expect(() => S().getProjectProfit(project.id)).not.toThrow()
  expect(() => S().getProjectBillingGuard(project.id)).not.toThrow()
  // قراءة لاحقة: التسلسل كله (استردادان + إشعار معاد) يُعاد تشغيله بلا علم تجربة
  expect(() => assertAdvanceRecoveryBasis(project.id, S().clientAdvances, S().projectExtracts, new Map(S().journal.map((row) => [row.id, row])), new Set(['1101']))).not.toThrow()
})

it('الرصيد المعاد قابل للرد على العميل، ولا مستخلص جديد بعد إشعار (قاعدة قائمة)، وحارس التاريخ المالي يقبل اللقطتين ويرفض العبث', () => {
  const { project, item, second, advance } = setup()
  const before = S()
  S().refundProjectExtract(notice(second.id, item.id, 5, 2_000))
  expect(S().getAdvanceBalance(project.id)).toBe(5_500)
  // المسار التشغيلي للمعاد: رد الدفعة على العميل بالخزينة (5,500 = 11,500 − 6,000) بإشعار دائن ضريبي
  expect(() => S().refundClientAdvance({ advanceId: advance.id, amountMinor: 5_501, treasury: '1101', evidenceReference: 'TRF-9', reason: 'إنهاء', confirmed: true, taxNoticeReference: 'CN-8' })).toThrow()
  const refund = S().refundClientAdvance({ advanceId: advance.id, amountMinor: 5_500, treasury: '1101', evidenceReference: 'TRF-9', reason: 'إنهاء', confirmed: true, taxNoticeReference: 'CN-8' })
  expect(refund).toMatchObject({ amountMinor: 5_500, netMinor: 4_783, vatMinor: 717 })
  expect(S().getAdvanceBalance(project.id)).toBe(0)
  expect(() => S().addProjectExtract({ projectId: project.id, description: 'أعمال 3', payment: 'credit', vatPercent: 15, advanceRecoveryMinor: 2_000, extractQtyLines: [{ boqItemId: item.id, cumulativeQty: 60 }] })).toThrow(/إشعار دائن لمستخلص المشروع/)
  const after = { ...S(), clientAdvances: S().clientAdvances, projectExtracts: S().projectExtracts, retentionReleases: [] }
  expect(() => assertProjectFinancialHistoryPreserved(before as never, after as never)).not.toThrow()
  expect(() => assertProjectFinancialHistoryPreserved(before as never, { ...after, clientAdvances: S().clientAdvances.map((row) => ({ ...row, recoveredMinor: row.recoveredMinor - 1 })) } as never)).toThrow()
})

it('الرد النقدي: الخزينة تُدائن بالإشعار ناقص المعاد، والمقدمة تُعاد دون حركة ماكينة', () => {
  const { project, item, first, advance } = setup()
  const treasuryBefore = S().journal.flatMap((row) => row.lines).filter((l) => l.accountCode === '1101').reduce((sum, l) => sum + l.debit - l.credit, 0)
  expect(treasuryBefore).toBe(11_500)
  const refunded = S().refundProjectExtract(notice(first.id, item.id, 5, 1_000, { mode: 'cash', treasury: '1101', evidence: { taxNoticeReference: 'CN-502', settlementReference: 'TRF-77' } }))
  const entryId = refunded.refunds!.at(-1)!.journalEntryId
  expect(line(entryId, '1101')).toBe(4_750); expect(line(entryId, '2109')).toBe(870); expect(line(entryId, '1104')).toBe(0); expect(line(entryId, '2102')).toBe(130 - 750)
  expect(S().clientAdvances[0].recoveredMinor).toBe(7_000)
  expect(S().paymentTerminalTransactions ?? []).toEqual([])
  expect(S().clientAdvances[0].recoveredVatMinor).toBe(1_043 - 130) // حصة آخر 1,000 من الجزء 3,000: 391 − 261
  void advance; void project
})

it('خارج الحدود أو غير صريح أو سالب: رفض بلا أي كتابة؛ والحد الأدنى يصير موجبًا حين يقل المتبقي عن الاسترداد', () => {
  const { item, second } = setup()
  const before = S()
  expect(() => S().refundProjectExtract(notice(second.id, item.id, 5, 3_001))).toThrow(/غير صالح/)
  expect(() => S().refundProjectExtract(notice(second.id, item.id, 5, -1))).toThrow(/صراحةً/)
  expect(() => S().refundProjectExtract({ ...notice(second.id, item.id, 5, 0), restoredAdvanceMinor: undefined })).toThrow(/صراحةً/)
  expect(S().journal).toBe(before.journal); expect(S().clientAdvances).toBe(before.clientAdvances); expect(S().projectExtracts).toBe(before.projectExtracts)
  // إشعار 20,700 (18 وحدة): المتبقي على العميل 2,300 < الاسترداد 3,000 ⇒ الحد الأدنى للمعاد 700
  expect(() => S().refundProjectExtract(notice(second.id, item.id, 18, 0))).toThrow(/لا يغطي|غير صالح/)
  expect(S().journal).toBe(before.journal)
  const refunded = S().refundProjectExtract(notice(second.id, item.id, 18, 700))
  expect(refunded.refunds!.at(-1)).toMatchObject({ amountMinor: 20_700, restoredAdvanceMinor: 700 })
  expect(S().getAdvanceBalance(1)).toBe(4_200) // 11,500 − (8,000 − 700)
  // إشعار ثانٍ (وحدتان = 2,300) يستهلك بقية المستخلص: الاسترداد المتبقي 2,300 ⇒ المعاد كله 2,300 وللعميل صفر
  const second2 = S().refundProjectExtract(notice(second.id, item.id, 2, 2_300))
  expect(second2.refunds!.at(-1)).toMatchObject({ amountMinor: 2_300, restoredAdvanceMinor: 2_300 })
  expect(line(second2.refunds!.at(-1)!.journalEntryId, '1104')).toBe(0)
  expect(S().getAdvanceBalance(1)).toBe(6_500) // 11,500 − 5,000
})

it('الدمج المتزامن: إشعار معاد لمقدمة مع تعديل متزامن للدفعات أو المستخلصات ⇒ تعارض', () => {
  const { item, second } = setup()
  const base = S()
  const snap = (state: object) => JSON.stringify({ state })
  S().refundProjectExtract(notice(second.id, item.id, 5, 2_000))
  const local = S()
  const concurrentAdvance = { ...base, clientAdvances: base.clientAdvances.map((row) => ({ ...row, recoveredMinor: row.recoveredMinor - 500 })) }
  expect(() => mergeConcurrentSnapshots(snap(base), snap(local), snap(concurrentAdvance))).toThrow(/تعارض|تغيّرت|لا تطابق/)
  const concurrentExtract = { ...base, projectExtracts: base.projectExtracts.map((row) => row.id === second.id ? { ...row, description: 'تعديل متزامن' } : row) }
  expect(() => mergeConcurrentSnapshots(snap(base), snap(local), snap(concurrentExtract))).toThrow(/تعارض|تغيّر|لا تطابق/)
  // بعيد دون تعديل متزامن: الدمج يمرّ (النسخة 3 مقبولة لدى الحارس)
  expect(() => mergeConcurrentSnapshots(snap(base), snap(local), snap(base))).not.toThrow()
})
