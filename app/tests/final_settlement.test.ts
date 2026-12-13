/**
 * 1.0.81 — التسوية الختامية للمشروع (قرار المالك المُفوَّض د3، 2026-12-08).
 * القاعدة: مستند يجمع أرقام الدفتر (العقد الفعلي · المنفَّذ · المحتجز · الدفعات · مدفوعات العميل ·
 * الإشعارات · التوثيق) ويصنّف الاستقطاعات **بمستنداتها المرحَّلة** (إشعار دائن · أمر تغيير مخفِّض
 * معتمد · قيد يدوي دائن 1104) — لا قيد جديد. المسودة لا تُقفل شيئًا؛ **الاعتماد وحده** يُنهي
 * المشروع. الحُرّاس: لا تسوية بلا مستخلصات · لا اعتماد ومحتجز قائم · لا أوامر تغيير مسودة ·
 * لا تاريخ في سنة مقفلة · دليل استقطاع صحيح غير مكرَّر وضمن مبلغ المستند · بصمة التزامن مطابقة.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { finalSettlementStatement, finalSettlementEvidenceOptions, validateFinalSettlementDeductions, finalSettlementBlockers, FINAL_SETTLEMENT_STATUS_LABELS } from '../src/core/finalSettlement.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
  useAppStore.setState({ ...app, fiscalYears: [], setup: { ...app.setup, countryCode: 'SA', allowNegativeTreasury: true, vatPercent: 15 } })
  useRawDataStore.setState({ ...original, branches: [], activeBranchId: null, currentUserId: null, appUsers: [], customers: [], projects: [], boqItems: [], projectExtracts: [], changeOrders: [], clientAdvances: [], clientAdvanceRefunds: [], retentionReleases: [], projectFinalSettlements: [], journal: [], vouchers: [], clientSettlements: [], auditLog: [], treasuries: [{ code: '1101', nameAr: 'الخزينة', branchId: null, isMain: true }] } as never)
})
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app) })

function setup(retentionPercent = 10, withFinal = true) {
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'جهة حكومية', phone: '', creditLimitMinor: 0, notes: '' })
  const customer = S().customers.at(-1)!
  const project = S().addProject({ nameAr: 'مشروع طريق', clientId: customer.id, clientName: customer.nameAr, contractValueMinor: 50_000, retentionPercent, startDate: '2026-01-01', notes: '' })
  const boq = S().addBoqItem({ projectId: project.id, code: '1', descriptionAr: 'رصفة', unit: 'م2', qty: 1000, unitPriceMinor: 50 })
  const first = S().addProjectExtract({ projectId: project.id, description: 'حصر أول', payment: 'credit', vatPercent: 15, extractQtyLines: [{ boqItemId: boq.id, cumulativeQty: 400 }] } as never)
  const final = withFinal ? S().addProjectExtract({ projectId: project.id, description: 'ختامي', payment: 'credit', vatPercent: 15, isFinal: true, extractQtyLines: [{ boqItemId: boq.id, cumulativeQty: 1000 }] } as never) : null
  return { customer, project, boq, first, final }
}

describe('نواة التسوية الختامية', () => {
  it('يجمع أرقام الدفتر: العقد الفعلي، صافي المنفَّذ، الضريبة، المحتجز، الدفعات، ذمة العميل والتوثيق', () => {
    const snapshot = finalSettlementStatement({
      contractOriginalMinor: 100_000, changeOrders: [{ status: 'approved', amountMinor: 10_000 }, { status: 'draft', amountMinor: -5_000 }],
      extracts: [
        { id: 1, date: '2026-02-01', payment: 'credit', advanceRecoveryMinor: 2_000, totals: { grossMinor: 60_000, vatMinor: 9_000, retentionMinor: 6_000, dueMinor: 63_000 } },
        { id: 2, date: '2026-03-01', isFinal: true, payment: 'cash', totals: { grossMinor: 50_000, vatMinor: 7_500, retentionMinor: 5_000, dueMinor: 52_500 }, refundedMinor: 1_150, refundedTaxMinor: 150, refunds: [{ mode: 'customer_credit', amountMinor: 1_150, journalEntryId: 77 }] },
      ],
      retentionHeldMinor: 11_000, retentionReleasedMinor: 0, retentionRemainingMinor: 11_000,
      advances: [{ amountMinor: 30_000, recoveredMinor: 2_000 }], advanceRefunds: [{ amountMinor: 1_000 }], clientPaidMinor: 20_000, documentedGrossMinor: 63_000,
      deductions: [{ amountMinor: 1_150 }],
    })
    expect(snapshot).toMatchObject({
      contractOriginalMinor: 100_000, contractEffectiveMinor: 110_000, changeOrdersPendingMinor: 5_000,
      extractsCount: 2, lastExtractDate: '2026-03-01', hasFinalExtract: true,
      executedNetMinor: 110_000 - 1_000, vatChargedMinor: 16_500 - 150,
      retentionHeldMinor: 11_000, retentionRemainingMinor: 11_000,
      advancesReceivedMinor: 30_000, advancesRecoveredMinor: 2_000, advancesRefundedMinor: 1_000, advancesRemainingMinor: 27_000,
      clientInvoicedMinor: 61_000, clientPaidMinor: 20_000, creditNoticesMinor: 1_150, clientOutstandingMinor: 39_850,
      documentedGrossMinor: 63_000, deductionsMinor: 1_150, balanceDueFromClientMinor: 50_850,
    })
  })
  it('خيارات الدليل: إشعار دائن وأمر تخفيض معتمد وقيد يدوي دائن للعميل — دون المعكوس أو غير المرتبط', () => {
    const options = finalSettlementEvidenceOptions({
      clientId: 7,
      extracts: [{ id: 1, extractNumber: 'EX-1', refunds: [{ mode: 'customer_credit', amountMinor: 500, journalEntryId: 11 }, { mode: 'cash', amountMinor: 300, journalEntryId: 12 }] }],
      changeOrders: [{ id: 5, number: 'CO-1', titleAr: 'تخفيض', status: 'approved', amountMinor: -2_000 }, { id: 6, number: 'CO-2', titleAr: 'مسودة', status: 'draft', amountMinor: -1_000 }, { id: 7, number: 'CO-3', titleAr: 'زيادة', status: 'approved', amountMinor: 1_000 }],
      journal: [
        { id: 21, entryNumber: 21, date: '2026-03-01', description: 'غرامة', sourceType: 'manual', reversesEntryId: null, reversedByEntryId: null, lines: [{ accountCode: '1104', credit: 700, partyKind: 'customer', partyId: 7 }, { accountCode: '5108', credit: 0 }] },
        { id: 22, entryNumber: 22, date: '2026-03-02', description: 'معكوس', sourceType: 'manual', reversesEntryId: 21, reversedByEntryId: null, lines: [{ accountCode: '1104', credit: 700 }] },
        { id: 23, entryNumber: 23, date: '2026-03-02', description: 'قيد مستخلص', sourceType: 'project_extract', reversesEntryId: null, reversedByEntryId: null, lines: [{ accountCode: '1104', credit: 900 }] },
        { id: 24, entryNumber: 24, date: '2026-03-03', description: 'قيد بلا عميل', sourceType: 'manual', reversesEntryId: null, reversedByEntryId: null, lines: [{ accountCode: '5108', credit: 100 }] },
        // قيد يدوي دائن لعميل آخر — لا يُعرض كدليل لمشروع عميله 7
        { id: 25, entryNumber: 25, date: '2026-03-03', description: 'غرامة عميل آخر', sourceType: 'manual', reversesEntryId: null, reversedByEntryId: null, lines: [{ accountCode: '1104', credit: 900, partyKind: 'customer', partyId: 8 }] },
        // قيد قديم بسطر 1104 بلا طرف — لا يُنسب لعميل فلا يُعرض
        { id: 26, entryNumber: 26, date: '2026-03-04', description: 'قيد قديم بلا طرف', sourceType: 'manual', reversesEntryId: null, reversedByEntryId: null, lines: [{ accountCode: '1104', credit: 300 }] },
      ],
    })
    expect(options.map((o) => o.key)).toEqual(['credit_notice:11', 'change_order:5', 'journal_entry:21'])
    expect(options.find((o) => o.key === 'change_order:5')?.maxMinor).toBe(2_000)
    expect(options.find((o) => o.key === 'journal_entry:21')?.maxMinor).toBe(700)
    // مشروع بلا عميل: لا خيارات قيود يدوية إطلاقًا
    expect(finalSettlementEvidenceOptions({ clientId: null, extracts: [], changeOrders: [], journal: [{ id: 21, date: '2026-03-01', description: '', sourceType: 'manual', reversesEntryId: null, reversedByEntryId: null, lines: [{ accountCode: '1104', credit: 700, partyKind: 'customer', partyId: 7 }] }] })).toEqual([])
    // بند يستند إلى قيد عميل آخر يُرفض: المرجع ليس ضمن خيارات المشروع
    expect(validateFinalSettlementDeductions([{ ...{ labelAr: 'بند', amountMinor: 100 }, evidence: { kind: 'journal_entry', journalEntryId: 25 } }], options)[0]).toMatch(/المستند المرجعي غير موجود/)
    // مدخل تالف بلا وصف ولا دليل: رسالتان واضحتان لا خطأ تقني
    expect(validateFinalSettlementDeductions([{ amountMinor: 100 } as never], options)).toEqual([expect.stringMatching(/اكتب وصفًا/), expect.stringMatching(/المستند المرجعي غير موجود/)])
    const base = { labelAr: 'بند', amountMinor: 500 }
    expect(validateFinalSettlementDeductions([{ ...base, evidence: { kind: 'credit_notice', extractId: 1, journalEntryId: 11 } }, { ...base, amountMinor: 2000, evidence: { kind: 'change_order', changeOrderId: 5 } }], options)).toEqual([])
    expect(validateFinalSettlementDeductions([{ ...base, evidence: { kind: 'credit_notice', extractId: 1, journalEntryId: 99 } }], options)[0]).toMatch(/المستند المرجعي غير موجود/)
    expect(validateFinalSettlementDeductions([{ ...base, amountMinor: 701, evidence: { kind: 'journal_entry', journalEntryId: 21 } }], options)[0]).toMatch(/يتجاوز مبلغ المستند \(700\)/)
    expect(validateFinalSettlementDeductions([{ ...base, amountMinor: 400, evidence: { kind: 'credit_notice', extractId: 1, journalEntryId: 11 } }, { ...base, amountMinor: 200, evidence: { kind: 'credit_notice', extractId: 1, journalEntryId: 11 } }], options)[0]).toMatch(/مجموع الاستقطاع .* \(600\) يتجاوز/)
    expect(validateFinalSettlementDeductions([{ ...base, labelAr: '  ', amountMinor: 0, evidence: { kind: 'change_order', changeOrderId: 6 } }], options)).toEqual([expect.stringMatching(/اكتب وصفًا/), expect.stringMatching(/مبلغ صحيح موجب/), expect.stringMatching(/المستند المرجعي غير موجود/)])
  })
  it('الموانع: لا مستخلصات · محتجز قائم · أوامر مسودة · سنة مقفلة · دليل غير صحيح', () => {
    const snapshot = finalSettlementStatement({ contractOriginalMinor: 1, changeOrders: [], extracts: [], retentionHeldMinor: 0, retentionReleasedMinor: 0, retentionRemainingMinor: 0, advances: [], advanceRefunds: [], clientPaidMinor: 0, documentedGrossMinor: 0, deductions: [] })
    expect(finalSettlementBlockers({ snapshot, settlementDate: '2026-12-09', closedYearName: null, deductionErrors: [] }).map((b) => b.code)).toEqual(['no_extracts'])
    expect(finalSettlementBlockers({ snapshot: { ...snapshot, extractsCount: 1, retentionRemainingMinor: 5, changeOrdersPendingMinor: 100 }, settlementDate: '2025-01-01', closedYearName: '2025', deductionErrors: ['بند 1: سيئ'] }).map((b) => b.code)).toEqual(['retention_remaining', 'pending_change_orders', 'closed_year', 'deduction_invalid'])
    expect(FINAL_SETTLEMENT_STATUS_LABELS.draft).toMatch(/لا تُقفل/)
  })
})

describe('المخزن: مسودة لا تُقفل، والاعتماد يُنهي المشروع', () => {
  it('العرض الحيّ يعكس المستخلصات والمحتجز، والمحتجز القائم يمنع الاعتماد حتى تحصيله', () => {
    const { project, boq, first } = setup()
    S().refundProjectExtract({ extractId: first.id, amountMinor: 1_050, quantities: [{ boqItemId: boq.id, qty: 20 }], mode: 'customer_credit', reason: 'رفض جزء من الأعمال', evidence: { taxNoticeReference: 'CN-101' } } as never)
    const view = S().getProjectFinalSettlement(project.id)
    expect(view.settlement).toBeNull()
    expect(view.snapshot.extractsCount).toBe(2)
    expect(view.snapshot.hasFinalExtract).toBe(true)
    expect(view.snapshot.contractEffectiveMinor).toBe(50_000)
    expect(view.snapshot.creditNoticesMinor).toBe(1_050)
    expect(view.snapshot.retentionRemainingMinor).toBeGreaterThan(0)
    expect(view.snapshot.retentionHeldMinor).toBe(view.snapshot.retentionReleasedMinor + view.snapshot.retentionRemainingMinor)
    expect(view.blockers.map((b) => b.code)).toEqual(['retention_remaining'])
    expect(view.evidenceOptions.map((o) => o.kind)).toEqual(['credit_notice'])
    expect(S().projects.find((p) => p.id === project.id)?.status).toBe('active')
    // مسودة ببند استقطاع مرتبط بالإشعار — المشروع يبقى جاريًا
    const notice = view.evidenceOptions[0]
    const draft = S().saveFinalSettlementDraft(project.id, { date: '2026-12-09', notes: 'مراجعة مبدئية', deductions: [{ labelAr: 'أعمال مرفوضة', amountMinor: 1_050, evidence: { kind: 'credit_notice', extractId: notice.refId, journalEntryId: notice.journalEntryId! } }] })
    expect(draft).toMatchObject({ status: 'draft', number: 'FST-0001', deductions: [{ id: 1, labelAr: 'أعمال مرفوضة', amountMinor: 1_050 }] })
    expect(draft.snapshot.deductionsMinor).toBe(1_050)
    expect(S().projects.find((p) => p.id === project.id)?.status).toBe('active')
    expect(() => S().approveFinalSettlement(project.id, S().getProjectFinalSettlement(project.id).fingerprint)).toThrow(/المحتجز القائم .* لم يُحصَّل/)
    expect(S().projectFinalSettlements[0].status).toBe('draft')
  })
  it('دليل غير صحيح يُرفض عند الحفظ: مرجع مجهول، مبلغ فوق المستند، وتاريخ في سنة مقفلة', () => {
    const { project, boq, first } = setup(0)
    S().refundProjectExtract({ extractId: first.id, amountMinor: 1_150, quantities: [{ boqItemId: boq.id, qty: 20 }], mode: 'customer_credit', reason: 'رفض', evidence: { taxNoticeReference: 'CN-102' } } as never)
    expect(() => S().saveFinalSettlementDraft(project.id, { date: '2026-12-09', notes: '', deductions: [{ labelAr: 'x', amountMinor: 100, evidence: { kind: 'journal_entry', journalEntryId: 999 } }] })).toThrow(/المستند المرجعي غير موجود/)
    expect(() => S().saveFinalSettlementDraft(project.id, { date: '2026-12-09', notes: '', deductions: [{ labelAr: 'x', amountMinor: 1_151, evidence: { kind: 'credit_notice', extractId: first.id, journalEntryId: S().projectExtracts.find((e) => e.id === first.id)!.refunds![0].journalEntryId } }] })).toThrow(/يتجاوز مبلغ المستند/)
    useAppStore.setState({ ...useAppStore.getState(), fiscalYears: [{ id: 1, nameAr: '2025', startDate: '2025-01-01', endDate: '2025-12-31', status: 'closed', branchId: null }] as never })
    expect(() => S().saveFinalSettlementDraft(project.id, { date: '2025-06-01', notes: '', deductions: [] })).toThrow(/السنة المالية المقفلة «2025»/)
    expect(() => S().saveFinalSettlementDraft(project.id, { date: '2999-01-01', notes: '', deductions: [] })).toThrow(/ليس في المستقبل|لا يكون في المستقبل/)
    expect(S().projectFinalSettlements).toEqual([])
  })
  it('الاعتماد: أوامر التغيير المسودة تمنع، والبصمة المتقادمة تُرفض، ثم يُقفل المشروع وتُثبَّت اللقطة والتدقيق — ولا يُعدَّل بعده', () => {
    const { project, boq, first } = setup(0, false)
    S().refundProjectExtract({ extractId: first.id, amountMinor: 1_150, quantities: [{ boqItemId: boq.id, qty: 20 }], mode: 'customer_credit', reason: 'رفض', evidence: { taxNoticeReference: 'CN-102' } } as never)
    // قيد يدوي دائن للعميل (غرامة) — دليل قابل للاستقطاع
    S().postManualEntry({ date: '2026-11-01', description: 'غرامة تأخير مشروع طريق', lines: [{ accountCode: '5108', debit: 2_000, credit: 0 }, { accountCode: '1104', debit: 0, credit: 2_000, partyKind: 'customer', partyId: S().customers[0].id }] })
    expect(S().getProjectFinalSettlement(project.id).evidenceOptions.map((o) => o.kind)).toEqual(['credit_notice', 'journal_entry'])
    const order = S().addChangeOrder({ projectId: project.id, titleAr: 'تخفيض نطاق', amountMinor: -1_000 })
    expect(S().getProjectFinalSettlement(project.id).blockers.map((b) => b.code)).toEqual(['pending_change_orders'])
    S().setChangeOrderStatus(order.id, 'rejected')
    const manual = S().journal.find((e) => e.description === 'غرامة تأخير مشروع طريق')!
    S().saveFinalSettlementDraft(project.id, { date: '2026-12-09', notes: 'اتفاق مع الجهة', deductions: [{ labelAr: 'أعمال مرفوضة', amountMinor: 1_150, evidence: { kind: 'credit_notice', extractId: first.id, journalEntryId: S().projectExtracts.find((e) => e.id === first.id)!.refunds![0].journalEntryId } }, { labelAr: 'غرامة تأخير', amountMinor: 2_000, evidence: { kind: 'journal_entry', journalEntryId: manual.id } }] })
    const stale = S().getProjectFinalSettlement(project.id).fingerprint
    S().addBoqItem({ projectId: project.id, code: '2', descriptionAr: 'إضافي', unit: 'م', qty: 1, unitPriceMinor: 1 })
    useRawDataStore.setState({ projects: S().projects.map((row) => row.id === project.id ? { ...row, notes: `${row.notes} — تعديل متزامن` } : row) } as never)
    expect(() => S().approveFinalSettlement(project.id, stale)).toThrow(/تغيّرت بيانات المشروع/)
    const approved = S().approveFinalSettlement(project.id, S().getProjectFinalSettlement(project.id).fingerprint)
    expect(approved.status).toBe('approved')
    expect(approved.approvalSnapshot?.deductionsMinor).toBe(3_150)
    expect(approved.projectStatusAtApproval).toBe('active')
    const after = S().projects.find((p) => p.id === project.id)!
    expect(after.status).toBe('completed')
    expect(after.finalSettlementId).toBe(approved.id)
    expect(typeof after.completedAt).toBe('string')
    expect(S().auditLog.at(-1)?.title).toMatch(/اعتماد تسوية ختامية FST-0001 لمشروع «مشروع طريق»/)
    expect(S().auditLog.at(-1)?.title).toMatch(/أُقفل المشروع بهذه التسوية/)
    expect(S().getProjectFinalSettlement(project.id).settlement?.status).toBe('approved')
    expect(() => S().saveFinalSettlementDraft(project.id, { date: '2026-12-09', notes: '', deductions: [] })).toThrow(/معتمدة — لا تُعدَّل/)
    expect(() => S().deleteFinalSettlementDraft(project.id)).toThrow(/معتمدة — لا تُحذف/)
    expect(() => S().addProjectExtract({ projectId: project.id, description: 'بعد الإقفال', payment: 'credit', vatPercent: 15, grossMinor: 100 } as never)).toThrow()
  })
  it('مشروع أُقفل سلفًا بتحصيل المحتجز: تُعتمد التسوية كمستند ختامي دون تغيير وقت الإقفال', () => {
    const { project } = setup(10)
    S().releaseRetention(project.id, '1101')
    expect(S().projects.find((p) => p.id === project.id)?.status).toBe('completed')
    const completedAt = S().projects.find((p) => p.id === project.id)!.completedAt
    const view = S().getProjectFinalSettlement(project.id)
    expect(view.blockers).toEqual([])
    expect(view.snapshot.retentionReleasedMinor).toBe(view.snapshot.retentionHeldMinor)
    expect(view.snapshot.retentionRemainingMinor).toBe(0)
    S().saveFinalSettlementDraft(project.id, { date: '2026-12-09', notes: 'بعد التحصيل', deductions: [] })
    const approved = S().approveFinalSettlement(project.id, S().getProjectFinalSettlement(project.id).fingerprint)
    expect(approved.projectStatusAtApproval).toBe('completed')
    expect(S().projects.find((p) => p.id === project.id)).toMatchObject({ status: 'completed', completedAt, finalSettlementId: approved.id })
    expect(S().auditLog.at(-1)?.title).toMatch(/كان مكتملًا بتحصيل المحتجز/)
  })
  it('حذف المسودة يعيد المشروع بلا تسوية، ومشروع بلا مستخلصات لا يُسوَّى، وغير المخوَّل لا يعتمد', () => {
    const { project } = setup(0)
    S().saveFinalSettlementDraft(project.id, { date: '2026-12-09', notes: '', deductions: [] })
    S().deleteFinalSettlementDraft(project.id)
    expect(S().projectFinalSettlements).toEqual([])
    const empty = S().addProject({ nameAr: 'فارغ', clientName: 'جهة', contractValueMinor: 1_000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
    expect(S().getProjectFinalSettlement(empty.id).blockers.map((b) => b.code)).toEqual(['no_extracts'])
    S().saveFinalSettlementDraft(empty.id, { date: '2026-12-09', notes: '', deductions: [] })
    expect(() => S().approveFinalSettlement(empty.id, S().getProjectFinalSettlement(empty.id).fingerprint)).toThrow(/لا مستخلصات للمشروع/)
    S().saveFinalSettlementDraft(project.id, { date: '2026-12-09', notes: '', deductions: [] })
    useRawDataStore.setState({ appUsers: [{ id: 1, nameAr: 'كاشير', roleId: 'cashier', pinHash: 'x', active: true }], currentUserId: 1 } as never)
    expect(() => S().approveFinalSettlement(project.id, S().getProjectFinalSettlement(project.id).fingerprint)).toThrow(/لا تملك صلاحية اعتماد التسوية الختامية/)
    expect(S().projectFinalSettlements.find((row) => row.projectId === project.id)?.status).toBe('draft')
    // حذف المسودة بالصلاحية نفسها، ويُسجَّل في التدقيق
    expect(() => S().deleteFinalSettlementDraft(project.id)).toThrow(/لا تملك صلاحية حذف مسودة التسوية الختامية/)
    expect(S().projectFinalSettlements.find((row) => row.projectId === project.id)?.status).toBe('draft')
    useRawDataStore.setState({ currentUserId: null, appUsers: [] } as never)
    S().deleteFinalSettlementDraft(project.id)
    expect(S().projectFinalSettlements.map((row) => row.projectId)).toEqual([empty.id]) // مسودة المشروع «الفارغ» كما هي
    expect(S().auditLog.at(-1)?.title).toMatch(/حذف مسودة تسوية ختامية FST-0002 لمشروع «مشروع طريق»/)
  })
})
