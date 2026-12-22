/**
 * البند 5 — IFRS 15: أساس الاعتراف بالإيراد ومركز العقد، وفكّ الضريبة الشاملة لقيمة العقد.
 * النواة خالصة: تُختبر الحالات والحدود والرفض بلا مخزن ولا واجهة.
 */
import { describe, expect, it } from 'vitest'
import {
  CONTRACT_VAT_PERCENTS, REVENUE_RECOGNITION_EVIDENCE_MAX, contractPosition, effectiveContractValue, netFromInclusiveVat,
  projectReportCard, validateRevenueRecognition, type ChangeOrder,
} from '../src/core/contracting.ts'
import { FinancialDataReviewError } from '../src/core/financialDataReview.ts'

const project = (over: Partial<Parameters<typeof contractPosition>[0]['project']> = {}) => ({
  revenueRecognition: null, actualHandoverDate: null, contractEffectiveMinor: 100_000, ...over,
})

describe('contractPosition — مركز العقد وفق الأساس التعاقدي', () => {
  it('بلا أساس معلن تُحجب الأرقام ولا تُخمَّن', () => {
    const pos = contractPosition({ project: project(), billedNetMinor: 40_000, extractsCount: 1 })
    expect(pos).toMatchObject({ basis: null, status: 'unspecified', billedNetMinor: 40_000, recognizedRevenueMinor: null, contractAssetMinor: null, contractLiabilityMinor: null })
    expect(pos.note).toContain('غير محدد')
    expect(pos.note).toContain('تُحجب')
  })

  it('على مدى الزمن: الإيراد المعترف به = المفوتر الصافي؛ لا أصل ولا التزام من الفوترة', () => {
    const pos = contractPosition({ project: project({ revenueRecognition: 'over_time' }), billedNetMinor: 40_000, extractsCount: 2 })
    expect(pos).toMatchObject({ basis: 'over_time', status: 'aligned', recognizedRevenueMinor: 40_000, contractAssetMinor: 0, contractLiabilityMinor: 0 })
    expect(pos.note).toContain('المستخلصات المعتمدة')
    expect(pos.note).toContain('WIP')
  })

  it('نقطة زمنية قبل التسليم: المفوتر كله التزام عقد والإيراد صفر — والفعل يُذكر صراحة', () => {
    const pos = contractPosition({ project: project({ revenueRecognition: 'point_in_time' }), billedNetMinor: 40_000, extractsCount: 1 })
    expect(pos).toMatchObject({ basis: 'point_in_time', status: 'before_handover', handoverDate: null, recognizedRevenueMinor: 0, contractAssetMinor: 0, contractLiabilityMinor: 40_000 })
    expect(pos.note).toContain('تسوية الفرق يدوية')
    const empty = contractPosition({ project: project({ revenueRecognition: 'point_in_time' }), billedNetMinor: 0, extractsCount: 0 })
    expect(empty.contractLiabilityMinor).toBe(0)
    expect(empty.note).toContain('لا فوترة بعد')
  })

  it('نقطة زمنية بعد التسليم: الإيراد = العقد الفعلي؛ الفرق أصل عقد إن نقص الفوترة والتزام إن زادت', () => {
    const under = contractPosition({ project: project({ revenueRecognition: 'point_in_time', actualHandoverDate: '2026-01-31' }), billedNetMinor: 60_000, extractsCount: 3 })
    expect(under).toMatchObject({ status: 'after_handover', handoverDate: '2026-01-31', recognizedRevenueMinor: 100_000, contractAssetMinor: 40_000, contractLiabilityMinor: 0 })
    expect(under.note).toContain('أصل عقد')
    const over = contractPosition({ project: project({ revenueRecognition: 'point_in_time', actualHandoverDate: '2026-01-31' }), billedNetMinor: 120_000, extractsCount: 4 })
    expect(over).toMatchObject({ status: 'after_handover', contractAssetMinor: 0, contractLiabilityMinor: 20_000 })
    expect(over.note).toContain('يزيد على قيمة العقد')
    const exact = contractPosition({ project: project({ revenueRecognition: 'point_in_time', actualHandoverDate: '2026-01-31' }), billedNetMinor: 100_000, extractsCount: 4 })
    expect(exact).toMatchObject({ contractAssetMinor: 0, contractLiabilityMinor: 0 })
  })
})

describe('validateRevenueRecognition — الأساس يُختار بدليل ولا يُكتب دليل بلا أساس', () => {
  it('يقبل الأساس بدليله ويرفض ما عداه', () => {
    expect(validateRevenueRecognition({ basis: 'over_time', evidence: 'البند 4 — إنشاء على أرض العميل' })).toEqual([])
    expect(validateRevenueRecognition({ basis: null, evidence: undefined })).toEqual([])
    expect(validateRevenueRecognition({ basis: 'point_in_time', evidence: '  ' })).toEqual(['دليل أساس الاعتراف من العقد مطلوب (بند/طبيعة الأعمال)'])
    expect(validateRevenueRecognition({ basis: null, evidence: 'دليل بلا أساس' })).toEqual(['اختر أساس الاعتراف أولاً أو احذف دليله'])
    expect(validateRevenueRecognition({ basis: 'weird' as never, evidence: 'x' })).toEqual(['أساس الاعتراف بالإيراد غير صالح'])
    expect(validateRevenueRecognition({ basis: 'over_time', evidence: 'أ'.repeat(REVENUE_RECOGNITION_EVIDENCE_MAX + 1) })).toEqual([`دليل أساس الاعتراف بحد أقصى ${REVENUE_RECOGNITION_EVIDENCE_MAX} حرف`])
    expect(validateRevenueRecognition({ basis: 'over_time', evidence: 'أ'.repeat(REVENUE_RECOGNITION_EVIDENCE_MAX) })).toEqual([])
  })
})

describe('netFromInclusiveVat — فكّ الضريبة الشاملة مرة واحدة عند الإدخال', () => {
  it('الصافي = الإجمالي × 100 ÷ (100 + النسبة) بأقرب وحدة صغرى', () => {
    expect(CONTRACT_VAT_PERCENTS).toEqual([0, 5, 15])
    expect(netFromInclusiveVat(115_000, 15)).toBe(100_000)
    expect(netFromInclusiveVat(105_000, 5)).toBe(100_000)
    expect(netFromInclusiveVat(100_000, 0)).toBe(100_000)
    expect(netFromInclusiveVat(1, 15)).toBe(1) // 0.87 → 1 (أقرب وحدة)
    expect(netFromInclusiveVat(0, 15)).toBe(0)
  })
  it('يرفض الإجمالي السالب وغير الصحيح والنسبة خارج النطاق', () => {
    expect(() => netFromInclusiveVat(-5, 15)).toThrow(FinancialDataReviewError)
    expect(() => netFromInclusiveVat(1.5, 15)).toThrow(FinancialDataReviewError)
    expect(() => netFromInclusiveVat(1000, 101)).toThrow(FinancialDataReviewError)
    expect(() => netFromInclusiveVat(1000, -1)).toThrow(FinancialDataReviewError)
    expect(() => netFromInclusiveVat(1000, Number.NaN)).toThrow(FinancialDataReviewError)
  })
})

describe('projectReportCard — البطاقة تحمل مركز العقد بالعقد الفعلي (بعد أوامر التغيير)', () => {
  it('يحسب المركز من قيمة العقد الفعلية والمستخلصات الصافية', () => {
    const orders: ChangeOrder[] = [{ id: 1, projectId: 1, number: 'CO-0001', description: 'إضافي', amountMinor: 20_000, status: 'approved', date: '2026-02-01' } as unknown as ChangeOrder]
    expect(effectiveContractValue(100_000, orders)).toBe(120_000)
    const card = projectReportCard(
      { contractValueMinor: 100_000, revenueRecognition: 'point_in_time', actualHandoverDate: '2026-03-01' },
      [{ grossMinor: 90_000, vatMinor: 13_500, retentionMinor: 9_000, date: '2026-02-10' }],
      [], 0, orders, [],
    )
    expect(card.contractEffectiveMinor).toBe(120_000)
    expect(card.contractPosition).toMatchObject({ status: 'after_handover', billedNetMinor: 90_000, recognizedRevenueMinor: 120_000, contractAssetMinor: 30_000, contractLiabilityMinor: 0 })
    const legacy = projectReportCard({ contractValueMinor: 100_000 }, [{ grossMinor: 90_000, vatMinor: 0, retentionMinor: 0, date: '2026-02-10' }], [], 0, [], [])
    expect(legacy.contractPosition.status).toBe('unspecified')
  })
})
