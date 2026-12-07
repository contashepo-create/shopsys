/**
 * البند 10 — جرد البيانات التاريخية: قراءة فقط تُخرج ما يفتقر إلى دليل بلا تصحيح ولا تخمين.
 */
import { describe, expect, it } from 'vitest'
import { auditLegacyData, LEGACY_AUDITED_COLLECTIONS, legacyAuditCsvRow, type LegacyDataIssue } from '../src/core/legacyDataAudit.ts'

const journal = (...ids: number[]) => ids.map((id) => ({ id, date: '2026-01-01', lines: [], sourceType: 'purchase', sourceId: id, branchId: id === 3 ? 1 : null }))

describe('auditLegacyData — ما يُرصد وكيف يُصنَّف', () => {
  it('لقطة فارغة أو بمجموعات غير مصفوفات: صفر ملاحظات', () => {
    expect(auditLegacyData({}).summary).toMatchObject({ checkedDocuments: 0, total: 0, blocked: 0, review: 0 })
    expect(auditLegacyData({ purchases: 'nope', journal: null }).summary.total).toBe(0)
  })

  it('مستند بلا قيد مطابق = حجب؛ بتاريخ غير صالح = حجب؛ والفحص يشمل المجموعات الاثنتي عشرة', () => {
    const snapshot = {
      journal: journal(1, 2),
      purchases: [{ id: 10, invoiceNumber: 'PINV-0001', date: '2026-01-05', journalEntryId: 1, lines: [] }, { id: 11, invoiceNumber: 'PINV-0002', date: '2026-01-06', journalEntryId: 999, lines: [] }],
      sales: [{ id: 20, invoiceNumber: 'SINV-0001', date: '2026/01/07', journalEntryId: 2, lines: [] }],
      vouchers: [{ id: 30, voucherNumber: 'V-0001', date: '2026-01-08', journalEntryId: 2, amountMinor: 5 }],
    }
    const { issues, summary } = auditLegacyData(snapshot)
    expect(summary).toMatchObject({ checkedDocuments: 4, blocked: 2, review: 0 })
    expect(issues.map((i) => [i.kind, i.collection, i.id, i.ref])).toEqual([['missing_journal', 'purchases', 11, 'PINV-0002'], ['invalid_date', 'sales', 20, 'SINV-0001']])
    expect(issues.every((i) => i.severity === 'blocked')).toBe(true)
    expect(LEGACY_AUDITED_COLLECTIONS).toHaveLength(12)
  })

  it('منشأة متعددة الفروع: المستند والقيد بلا فرع = مراجعة؛ بفرع واحد لا تُرصد', () => {
    const doc = (id: number, branchId: number | null, journalEntryId = 4) => ({ id, invoiceNumber: `P-${id}`, date: '2026-01-05', journalEntryId, branchId })
    const multi = auditLegacyData({ journal: journal(4, 3), branches: [{ id: 1 }, { id: 2 }], purchases: [doc(1, null), doc(2, 1)], projectCosts: [{ id: 50, expenseNumber: 'PEX-1', date: '2026-01-05', journalEntryId: 3 }] })
    // purchases/1: المستند والقيد (4) بلا فرع ⇒ مراجعة · projectCosts/50: المستند بلا فرع لكن قيده (3) يحمل فرعاً ⇒ لا تُرصد
    expect(multi.issues.filter((i) => i.kind === 'missing_branch').map((i) => [i.collection, i.id])).toEqual([['purchases', 1]])
    expect(multi.summary.review).toBe(1)
    const single = auditLegacyData({ journal: journal(4), branches: [{ id: 1 }], purchases: [doc(1, null)] })
    expect(single.issues).toEqual([])
  })

  it('إشعار دائن بلا دليل كميات، واسترداد مقدمة بلا توزيع = مراجعة؛ ومستخلص المبلغ الإجمالي الحالي لا يُرصد', () => {
    const { issues } = auditLegacyData({
      journal: journal(1, 2, 3, 4),
      projectExtracts: [
        { id: 1, extractNumber: 'PRX-0001', date: '2026-01-05', journalEntryId: 1, refundedMinor: 1000 },
        { id: 2, extractNumber: 'PRX-0002', date: '2026-01-05', journalEntryId: 2, advanceRecoveryMinor: 5000 },
        { id: 3, extractNumber: 'PRX-0003', date: '2026-01-05', journalEntryId: 3, quantityCreditVersion: 2, advanceRecoveryMinor: 5000, advanceAllocations: [{ advanceId: 1, amountMinor: 5000 }], refunds: [{ grossMinor: 500 }] },
        { id: 4, extractNumber: 'PRX-0004', date: '2026-01-05', journalEntryId: 4 },
      ],
    })
    expect(issues.map((i) => [i.kind, i.id])).toEqual([['extract_without_quantity_evidence', 1], ['extract_advance_recovery_without_allocation', 2]])
  })

  it('السعودية فقط: دفعة مقدمة بلا واقعة ضريبية = مراجعة؛ وباقي الدول لا تُرصد', () => {
    const snapshot = { journal: journal(1, 2), clientAdvances: [{ id: 1, number: 'CA-0001', date: '2026-01-05', journalEntryId: 1 }, { id: 2, number: 'CA-0002', date: '2026-01-05', journalEntryId: 2, tax: { percent: 15 } }] }
    expect(auditLegacyData(snapshot, { countryCode: 'SA' }).issues.map((i) => [i.kind, i.id])).toEqual([['advance_without_tax_event', 1]])
    expect(auditLegacyData(snapshot, { countryCode: 'sa' }).issues).toHaveLength(1)
    expect(auditLegacyData(snapshot, { countryCode: 'EG' }).issues).toEqual([])
    expect(auditLegacyData(snapshot).issues).toEqual([])
  })

  it('سطر شراء بلا تكلفة مثبتة = مراجعة بمجموع السطور؛ وسطر بمصاريف فقط لا يُرصد', () => {
    const { issues } = auditLegacyData({
      journal: journal(1, 2),
      purchases: [
        { id: 1, invoiceNumber: 'P-1', date: '2026-01-05', journalEntryId: 1, lines: [{ itemId: 1, qty: 2, unitPriceMinor: 0, expenseShareMinor: 0, landedUnitCostMinor: 0 }, { itemId: 2, qty: 1, unitPriceMinor: 100, expenseShareMinor: 0, landedUnitCostMinor: 100 }] },
        { id: 2, invoiceNumber: 'P-2', date: '2026-01-05', journalEntryId: 2, lines: [{ itemId: 3, qty: 1, unitPriceMinor: 0, expenseShareMinor: 50, landedUnitCostMinor: 50 }] },
      ],
    })
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ kind: 'purchase_line_without_cost', id: 1, ref: 'P-1', severity: 'review' })
    expect(issues[0].detail).toContain('1 سطر')
  })

  it('الترتيب: الحجب أولاً ثم المجموعة والمعرف؛ والمرجع يسقط إلى #id حين لا رقم', () => {
    const { issues } = auditLegacyData({
      journal: [],
      purchases: [{ id: 2, invoiceNumber: 'P-2', date: '2026-01-05', journalEntryId: 7 }, { id: 1, date: '2026-01-05' }],
      sales: [{ id: 5, invoiceNumber: 'S-5', date: '2026-01-05', journalEntryId: 7 }],
      projectCosts: [{ id: 9, date: 'not-a-date', journalEntryId: 1 }],
    })
    // الحجب أولاً، ثم اسم المجموعة، ثم المعرف؛ وملاحظات المستند الواحد بترتيب الفحص (التاريخ ثم القيد)
    expect(issues.map((i) => [i.collection, i.id, i.kind, i.ref])).toEqual([
      ['projectCosts', 9, 'invalid_date', '#9'], ['projectCosts', 9, 'missing_journal', '#9'],
      ['purchases', 1, 'missing_journal', '#1'], ['purchases', 2, 'missing_journal', 'P-2'], ['sales', 5, 'missing_journal', 'S-5'],
    ])
    expect(issues.every((i) => i.severity === 'blocked')).toBe(true)
  })
})

describe('legacyAuditCsvRow — خلايا موحَّدة لا تُفسَّر كصيغ', () => {
  it('يبادئ الخلية النصية التي تبدأ برمز صيغة، ويُبقي الأرقام كما هي', () => {
    const issue: LegacyDataIssue = { kind: 'missing_journal', severity: 'blocked', collection: 'purchases', id: 7, ref: '=SUM(A1)', date: '2026-01-05', detail: '@danger' }
    const row = legacyAuditCsvRow(issue)
    expect(row['رقم المستند']).toBe("'=SUM(A1)")
    expect(row['البيان']).toBe("'@danger")
    expect(row['المعرف']).toBe(7)
    expect(row['الخطورة']).toBe('حجب')
    expect(Object.keys(row)).toEqual(['الخطورة', 'نوع الملاحظة', 'المجموعة', 'رقم المستند', 'المعرف', 'التاريخ', 'البيان'])
  })
})
