/**
 * 1.0.85 — إعادة فتح الختامي (قرار المالك المُفوَّض د5، 2026-12-08).
 * القاعدة: **النسخة البديلة بتاريخها الفعلي والأصل لا يُمسّ** — إعادة الفتح مستند إداري مؤرَّخ
 * (رقم · تاريخ القرار · سبب · مرجع · معتمد) لا قيد له؛ المستخلص الختامي وقيده وأثره في الدفتر
 * لا تتغير، وبعده تُقبل أوامر التغيير والبنود والمستخلصات حتى ختامي جديد يُعيد الإقفال.
 * العلم معطّل افتراضيًا (د5: تُختبر على جهازين قبل النشر) وتفعيله للمالك فقط.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { finalExtractLock, finalReopenNumber, reopenedFinalExtractIds, reopenFinalBlockers, assertFinalReopenHistoryPreserved, type FinalExtractReopen } from '../src/core/finalExtractReopen.ts'
import { assertProjectFinancialHistoryPreserved, assertProjectFinalHistoryPreserved } from '../src/core/projectFinancialHistoryGuard.ts'
import { mergeConcurrentSnapshots, newJournalEntries } from '../src/data/persistentStorage.ts'
import { todayLocalIso } from '../src/core/time.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
  useAppStore.setState({ ...app, fiscalYears: [], setup: { ...app.setup, countryCode: 'SA', allowNegativeTreasury: true, vatPercent: 15 } })
  useRawDataStore.setState({ ...original, branches: [], activeBranchId: null, currentUserId: null, appUsers: [], customers: [], projects: [], boqItems: [], projectExtracts: [], changeOrders: [], clientAdvances: [], clientAdvanceRefunds: [], retentionReleases: [], projectFinalSettlements: [], finalExtractReopens: [], finalExtractReopenEnabled: false, journal: [], vouchers: [], clientSettlements: [], auditLog: [], treasuries: [{ code: '1101', nameAr: 'الخزينة', branchId: null, isMain: true }] } as never)
})
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app) })

function setup(retentionPercent = 0) {
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'جهة حكومية', phone: '', creditLimitMinor: 0, notes: '' })
  const customer = S().customers.at(-1)!
  const project = S().addProject({ nameAr: 'مشروع طريق', clientId: customer.id, clientName: customer.nameAr, contractValueMinor: 50_000, retentionPercent, startDate: '2026-01-01', notes: '' })
  const boq = S().addBoqItem({ projectId: project.id, code: '1', descriptionAr: 'رصفة', unit: 'م2', qty: 1000, unitPriceMinor: 50 })
  const first = S().addProjectExtract({ projectId: project.id, description: 'حصر أول', payment: 'credit', vatPercent: 15, extractQtyLines: [{ boqItemId: boq.id, cumulativeQty: 400 }] } as never)
  const final = S().addProjectExtract({ projectId: project.id, description: 'ختامي', payment: 'credit', vatPercent: 15, isFinal: true, extractQtyLines: [{ boqItemId: boq.id, cumulativeQty: 1000 }] } as never)
  return { customer, project, boq, first, final }
}
const enable = () => S().setFinalExtractReopenEnabled(true)
const reopen = (projectId: number, patch: Record<string, unknown> = {}) => S().reopenFinalExtract({ projectId, reason: 'أمر تغيير إضافي من الجهة', evidenceReference: 'CO-0003', confirmed: true, ...patch } as never)

describe('نواة إعادة الفتح: القفل والموانع وحارس السجل', () => {
  it('القفل يتبع أحدث ختامي وسجل فتحه: بلا ختامي مفتوح · ختامي بلا فتح مقفل · فتح يرفع القفل · ختامي جديد يعيده', () => {
    const finalA = { id: 1, projectId: 7, isFinal: true }, finalB = { id: 5, projectId: 7, isFinal: true }
    expect(finalExtractLock(7, [], [])).toEqual({ finalExtract: null, reopen: null, locked: false })
    expect(finalExtractLock(7, [finalA as never], []).locked).toBe(true)
    const reopenA = { id: 1, projectId: 7, finalExtractId: 1 } as FinalExtractReopen
    expect(finalExtractLock(7, [finalA as never], [reopenA])).toEqual({ finalExtract: finalA, reopen: reopenA, locked: false })
    expect(finalExtractLock(7, [finalA as never, finalB as never], [reopenA])).toMatchObject({ locked: true, finalExtract: finalB, reopen: null })
    expect(finalReopenNumber(1)).toBe('RFX-0001')
    expect([...reopenedFinalExtractIds([reopenA])]).toEqual([1])
  })
  it('الموانع بالترتيب: العلم · لا ختامي · مفتوح سلفًا · مشروع مقفل · تسوية معتمدة · إشعار دائن · سنة مقفلة · تاريخ بأثر رجعي', () => {
    const final = { id: 1, projectId: 1, isFinal: true } as never
    const base = { flagEnabled: true, lock: { finalExtract: final, reopen: null, locked: true }, projectStatus: 'active', hasCreditNotices: false, approvedFinalSettlement: false, closedYearName: null, dateIsNotToday: false }
    expect(reopenFinalBlockers(base)).toEqual([])
    expect(reopenFinalBlockers({ ...base, flagEnabled: false })[0]).toMatch(/د5.*جهازين/)
    expect(reopenFinalBlockers({ ...base, lock: { finalExtract: null, reopen: null, locked: false } })).toEqual([expect.stringMatching(/لا مستخلص ختامي/)])
    const reopened = reopenFinalBlockers({ ...base, lock: { finalExtract: final, reopen: { id: 1, number: 'RFX-0001', date: '2026-12-01' } as FinalExtractReopen, locked: false } })
    expect(reopened).toEqual([expect.stringMatching(/مفتوح بالفعل منذ 2026-12-01 \(RFX-0001\)/)])
    expect(reopenFinalBlockers({ ...base, projectStatus: 'completed' })).toEqual([expect.stringMatching(/مقفل/)])
    expect(reopenFinalBlockers({ ...base, approvedFinalSettlement: true })).toEqual([expect.stringMatching(/تسوية ختامية معتمدة/)])
    expect(reopenFinalBlockers({ ...base, hasCreditNotices: true })).toEqual([expect.stringMatching(/إشعار دائن قائم/)])
    expect(reopenFinalBlockers({ ...base, closedYearName: '2025' })).toEqual([expect.stringMatching(/السنة المالية المقفلة «2025»/)])
    expect(reopenFinalBlockers({ ...base, dateIsNotToday: true })).toEqual([expect.stringMatching(/تاريخ قراره الفعلي/)])
  })
  it('حارس السجل: لا إسقاط ولا تعديل لسجل إعادة فتح، ويقبل الإضافة واختلاف ترتيب المفاتيح', () => {
    const record = { id: 1, number: 'RFX-0001', projectId: 4, branchId: null, finalExtractId: 9, date: '2026-12-12', reason: 'سبب', evidenceReference: 'CO-3', approvedBy: 'المالك', requestedBy: 'المالك', createdAt: '2026-12-12T10:00:00.000Z' }
    const current = { finalExtractReopens: [record] }
    expect(() => assertFinalReopenHistoryPreserved(current, { finalExtractReopens: [{ number: record.number, date: record.date, reason: record.reason, evidenceReference: record.evidenceReference, approvedBy: record.approvedBy, requestedBy: record.requestedBy, projectId: record.projectId, branchId: record.branchId, finalExtractId: record.finalExtractId, createdAt: record.createdAt, id: 1 }] })).not.toThrow()
    expect(() => assertFinalReopenHistoryPreserved(current, { finalExtractReopens: [record, { ...record, id: 2 }] })).not.toThrow()
    expect(() => assertFinalReopenHistoryPreserved({}, { finalExtractReopens: [] })).not.toThrow()
    expect(() => assertFinalReopenHistoryPreserved(current, { finalExtractReopens: [] })).toThrow(/تسقط أو تغيّر إعادة فتح الختامي #1/)
    expect(() => assertFinalReopenHistoryPreserved(current, { finalExtractReopens: [{ ...record, reason: 'معدّل' }] })).toThrow(/تسقط أو تغيّر/)
    expect(() => assertFinalReopenHistoryPreserved(current, {})).toThrow(/سجل إعادة فتح الختامي غير صالح/)
  })
})

describe('العلم معطّل افتراضيًا: لا إعادة فتح ولا تفعيل إلا من المالك', () => {
  it('القيمة الافتراضية معطّلة، والمحاولة تُرفض بسببه دون سجل، والتفعيل للمالك فقط ومسجَّل في التدقيق', () => {
    const { project } = setup()
    expect(S().finalExtractReopenEnabled).toBe(false)
    expect(S().getFinalReopenPreview(project.id)).toMatchObject({ flagEnabled: false, lock: { locked: true } })
    expect(S().getFinalReopenPreview(project.id).blockers[0]).toMatch(/د5/)
    expect(() => reopen(project.id)).toThrow(/غير مُفعَّلة/)
    expect(S().finalExtractReopens).toEqual([])
    useRawDataStore.setState({ appUsers: [{ id: 1, nameAr: 'كاشير', roleId: 'cashier', pinHash: 'x', active: true }], currentUserId: 1 } as never)
    expect(() => S().setFinalExtractReopenEnabled(true)).toThrow(/للمالك فقط/)
    expect(S().finalExtractReopenEnabled).toBe(false)
    useRawDataStore.setState({ appUsers: [{ id: 2, nameAr: 'المالك', roleId: 'owner', pinHash: 'x', active: true }], currentUserId: 2 } as never)
    S().setFinalExtractReopenEnabled(true)
    expect(S().finalExtractReopenEnabled).toBe(true)
    expect(S().auditLog.at(-1)?.title).toMatch(/تفعيل الميزة التجريبية «إعادة فتح الختامي»/)
    S().setFinalExtractReopenEnabled(false)
    expect(S().auditLog.at(-1)?.title).toMatch(/تعطيل الميزة التجريبية/)
  })
})

describe('إعادة الفتح: المستند الإداري يرفع القفل ولا يمسّ الختامي', () => {
  it('المستند: رقم RFX-0001 بتاريخ اليوم يشير إلى الختامي، والختامي وقيدة وبنوده وبنود العقد كما هي', () => {
    const { project, final } = setup()
    enable()
    const finalBefore = JSON.stringify(S().projectExtracts.find((row) => row.id === final.id))
    const journalBefore = JSON.stringify(S().journal)
    const doc = reopen(project.id)
    expect(doc).toMatchObject({ id: 1, number: 'RFX-0001', projectId: project.id, finalExtractId: final.id, date: todayLocalIso(), reason: 'أمر تغيير إضافي من الجهة', evidenceReference: 'CO-0003', approvedBy: 'المالك', requestedBy: 'المالك', branchId: null })
    expect(doc.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(JSON.stringify(S().projectExtracts.find((row) => row.id === final.id))).toBe(finalBefore)
    expect(JSON.stringify(S().journal)).toBe(journalBefore)
    expect(S().getFinalExtractLock(project.id)).toEqual({ finalExtract: S().projectExtracts.find((row) => row.id === final.id), reopen: doc, locked: false })
    expect(S().getFinalReopenPreview(project.id).blockers).toEqual([expect.stringMatching(/مفتوح بالفعل/)])
    expect(S().auditLog.at(-1)?.title).toMatch(/إعادة فتح الختامي RFX-0001 للمشروع «مشروع طريق»/)
    expect(S().auditLog.at(-1)?.title).toMatch(/CO-0003/)
    expect(S().projects.find((row) => row.id === project.id)?.status).toBe('active')
  })
  it('قبل العلم يُرفض كل تعديل؛ بعده تُضاف البنود وأوامر التغيير والمستخلصات، والختامي المفتوح لا يُعدَّل ولا يُشعَر ولا يُحوَّل جزئيًا', () => {
    const { project, boq, final } = setup()
    expect(() => S().addBoqItem({ projectId: project.id, code: '2', descriptionAr: 'إضافي', unit: 'م', qty: 10, unitPriceMinor: 100 })).toThrow(/مستخلص ختامي/)
    enable()
    reopen(project.id)
    const item = S().addBoqItem({ projectId: project.id, code: '2', descriptionAr: 'إضافي', unit: 'م', qty: 10, unitPriceMinor: 100 })
    expect(item.projectId).toBe(project.id)
    expect(() => S().updateBoqItem(item.id, { qty: 20 })).not.toThrow()
    const order = S().addChangeOrder({ projectId: project.id, titleAr: 'توسعة', amountMinor: 5_000 })
    expect(() => S().setChangeOrderStatus(order.id, 'approved')).not.toThrow()
    const extra = S().addProjectExtract({ projectId: project.id, description: 'أعمال إضافية', payment: 'credit', vatPercent: 15, grossMinor: 2_000 } as never)
    expect(extra.isFinal).toBeFalsy()
    expect(() => S().editProjectExtract({ extractId: final.id, description: 'تعديل', vatPercent: 15, payment: 'credit', reason: 'تصحيح' } as never)).toThrow(/أُعيد فتحه بمستند معتمد — لا يُعدَّل/)
    expect(() => S().editProjectExtract({ extractId: final.id, isFinal: false, description: 'x', vatPercent: 15, payment: 'credit', reason: 'x' } as never)).toThrow(/الأصل لا يُمسّ/)
    expect(() => S().refundProjectExtract({ extractId: final.id, amountMinor: 100, quantities: [], mode: 'customer_credit', reason: 'رفض', evidence: { taxNoticeReference: 'CN-1' } } as never)).toThrow(/لا إشعار عليه/)
    expect(S().projectExtracts.find((row) => row.id === final.id)?.isFinal).toBe(true)
    expect(S().projects.find((row) => row.id === project.id)?.status).toBe('active')
    expect(boq.id).toBeGreaterThan(0)
  })
  it('التسوية الختامية بعد الفتح تعرض «الختامي مُعاد فتحه» ومانعًا حتى يُصدر ختامي جديد؛ والختامي الجديد يعيد القفل ويرفع المانع', () => {
    const { project } = setup()
    enable()
    reopen(project.id)
    const view = S().getProjectFinalSettlement(project.id)
    expect(view.snapshot).toMatchObject({ hasFinalExtract: true, finalReopened: true })
    expect(view.blockers.map((row) => row.code)).toContain('final_reopened')
    expect(view.blockers.find((row) => row.code === 'final_reopened')?.message).toMatch(/أُعيد فتحه/)
    expect(() => S().saveFinalSettlementDraft(project.id, { date: todayLocalIso(), notes: '', deductions: [] })).not.toThrow()
    expect(() => S().approveFinalSettlement(project.id, S().getProjectFinalSettlement(project.id).fingerprint)).toThrow(/أُعيد فتحه بمستند معتمد/)
    // أمر تغيير معتمد يوسّع العقد، ثم بند إضافي ومستخلص جزئي له، ثم الختامي الجديد يغطيه كاملًا
    const order = S().addChangeOrder({ projectId: project.id, titleAr: 'توسعة', amountMinor: 5_000 })
    S().setChangeOrderStatus(order.id, 'approved')
    const item = S().addBoqItem({ projectId: project.id, code: '2', descriptionAr: 'أرصفة إضافية', unit: 'م2', qty: 100, unitPriceMinor: 50 })
    S().addProjectExtract({ projectId: project.id, description: 'جزئي للبند الإضافي', payment: 'credit', vatPercent: 15, extractQtyLines: [{ boqItemId: item.id, cumulativeQty: 40 }] } as never)
    const second = S().addProjectExtract({ projectId: project.id, description: 'ختامي جديد', payment: 'credit', vatPercent: 15, isFinal: true, extractQtyLines: [{ boqItemId: item.id, cumulativeQty: 100 }] } as never)
    expect(second.id).toBeGreaterThan(0)
    expect(S().getFinalExtractLock(project.id)).toMatchObject({ locked: true, reopen: null, finalExtract: { id: second.id } })
    expect(S().getFinalExtractLock(project.id).finalExtract?.id).toBe(second.id)
    expect(S().getProjectFinalSettlement(project.id).blockers.map((row) => row.code)).not.toContain('final_reopened')
    expect(() => S().addProjectExtract({ projectId: project.id, description: 'بعد الختامي الجديد', payment: 'credit', vatPercent: 15, grossMinor: 100 } as never)).toThrow(/ختامي/)
    // الختامي الجديد يُعاد فتحه بدوره بمستند مستقل يشير إليه هو لا إلى القديم
    const again = reopen(project.id)
    expect(again).toMatchObject({ number: 'RFX-0002', finalExtractId: second.id })
    expect(S().getFinalExtractLock(project.id)).toMatchObject({ locked: false, finalExtract: { id: second.id }, reopen: { id: again.id } })
  })
  it('الموانع عبر المخزن: مشروع مقفل · تاريخ بأثر رجعي · سبب أو مرجع ناقص · بلا إقرار', () => {
    const { project } = setup(10)
    enable()
    expect(() => reopen(project.id, { reason: '   ' })).toThrow(/إلزاميان/)
    expect(() => reopen(project.id, { evidenceReference: '' })).toThrow(/إلزاميان/)
    expect(() => reopen(project.id, { confirmed: false })).toThrow(/أقرّ الأثر/)
    expect(() => reopen(project.id, { date: '2026-01-01' })).toThrow(/تاريخ قراره الفعلي/)
    expect(S().finalExtractReopens).toEqual([])
    S().releaseRetention(project.id, '1101')
    expect(S().projects.find((row) => row.id === project.id)?.status).toBe('completed')
    expect(() => reopen(project.id)).toThrow(/المشروع مقفل/)
    expect(S().finalExtractReopens).toEqual([])
  })
  it('غير المخوَّل لا يعيد الفتح، وسجل إعادة الفتح يبقى مرتبطًا بمشروعه في نطاق الفرع', () => {
    const { project } = setup()
    enable()
    useRawDataStore.setState({ appUsers: [{ id: 1, nameAr: 'كاشير', roleId: 'cashier', pinHash: 'x', active: true }], currentUserId: 1 } as never)
    expect(() => reopen(project.id)).toThrow(/لا تملك صلاحية إعادة فتح الختامي/)
    useRawDataStore.setState({ currentUserId: null, appUsers: [], branches: [], activeBranchId: null } as never)
    reopen(project.id)
    expect(S().getFinalExtractLock(project.id).locked).toBe(false)
  })
})

describe('حرّاس الحفظ والدمج تعرف مستند إعادة الفتح', () => {
  const wrap = (state: object) => JSON.stringify({ state })
  const record = { id: 1, number: 'RFX-0001', projectId: 1, branchId: null, finalExtractId: 1, date: '2026-12-12', reason: 'سبب', evidenceReference: 'CO-3', approvedBy: 'المالك', requestedBy: 'المالك', createdAt: '2026-12-12T10:00:00.000Z' }
  const snapshot = (withReopen: boolean) => ({
    projectExtracts: [{ id: 1, projectId: 1, isFinal: true, journalEntryId: 1, extractNumber: 'PRX-1', createdAt: '2026-12-01T00:00:00.000Z' }],
    projects: [{ id: 1, contractValueMinor: 1000, retentionPercent: 10, branchId: null, nameAr: 'أ' }],
    changeOrders: [{ id: 1, projectId: 1, status: 'approved', amountMinor: 200, approvedAt: '2026-01-01', date: '2026-01-01' }],
    boqItems: [{ id: 1, projectId: 1, qty: 10, unitPriceMinor: 100, unit: 'م', quantityChange: 0, progressPercent: 100 }],
    journal: [],
    ...(withReopen ? { finalExtractReopens: [record] } : {}),
  })
  const grow = (s: Record<string, unknown>) => {
    (s.projectExtracts as unknown[]).push({ id: 2, projectId: 1, isFinal: false, journalEntryId: 2, extractNumber: 'PRX-2', createdAt: '2026-12-13T00:00:00.000Z' })
    ;(s.boqItems as unknown[]).push({ id: 2, projectId: 1, qty: 1, unitPriceMinor: 1, unit: 'م', quantityChange: 0, progressPercent: 0 })
    ;(s.changeOrders as unknown[]).push({ id: 2, projectId: 1, status: 'approved', amountMinor: 50, approvedAt: '2026-12-13', date: '2026-12-13' })
  }
  it('بلا مستند: تعديل أساس العقد بعد الختامي مرفوض كما كان؛ مع المستند: يُقبل في الحفظ والدمج', () => {
    const before = snapshot(false), after = structuredClone(before); grow(after)
    expect(() => assertProjectFinancialHistoryPreserved(before, after)).toThrow(/ختامي/)
    expect(() => assertProjectFinalHistoryPreserved(before, after)).toThrow(/ختامي/)
    const reopenedBefore = snapshot(true), reopenedAfter = structuredClone(reopenedBefore); grow(reopenedAfter)
    expect(() => assertProjectFinancialHistoryPreserved(reopenedBefore, reopenedAfter)).not.toThrow()
    expect(() => assertProjectFinalHistoryPreserved(reopenedBefore, reopenedAfter)).not.toThrow()
    expect(() => newJournalEntries(wrap(reopenedAfter), wrap(reopenedBefore))).not.toThrow()
    expect(() => mergeConcurrentSnapshots(wrap(reopenedBefore), wrap(reopenedAfter), wrap({ ...reopenedBefore, preferences: { theme: 'dark' } }))).not.toThrow()
    expect(() => newJournalEntries(wrap(after), wrap(before))).toThrow(/ختامي/)
  })
  it('سقوط المستند أو تغييره أو صورة ناقصة منه مرفوض في الحفظ المباشر', () => {
    const before = snapshot(true), after = structuredClone(before)
    expect(() => assertProjectFinancialHistoryPreserved(before, { ...after, finalExtractReopens: [] })).toThrow(/إعادة فتح الختامي #1/)
    expect(() => assertProjectFinancialHistoryPreserved(before, { ...after, finalExtractReopens: [{ ...record, reason: 'معدّل' }] })).toThrow(/إعادة فتح الختامي #1/)
    expect(() => assertProjectFinancialHistoryPreserved(before, { ...after, finalExtractReopens: [{ ...record, evidenceReference: '' }] })).toThrow(/إعادة فتح الختامي/)
    expect(() => assertProjectFinancialHistoryPreserved(before, { ...after, finalExtractReopens: 'سيئ' })).toThrow(/غير صالح/)
    expect(() => newJournalEntries(wrap({ ...after, finalExtractReopens: [] }), wrap(before))).toThrow(/إعادة فتح الختامي/)
  })
  it('هوية الختامي المفتوح نفسه تبقى محمية: لا سقوط ولا تحويل ولا تعديل مالي', () => {
    const before = snapshot(true)
    expect(() => assertProjectFinalHistoryPreserved(before, { ...before, projectExtracts: [] })).toThrow(/ختامي/)
    expect(() => assertProjectFinalHistoryPreserved(before, { ...before, projectExtracts: [{ ...(before.projectExtracts[0]), isFinal: false }] })).toThrow(/ختامي/)
    expect(() => assertProjectFinalHistoryPreserved(before, { ...before, projectExtracts: [{ ...(before.projectExtracts[0]), totals: { dueMinor: 1 } }] })).toThrow(/ختامي/)
  })
})
