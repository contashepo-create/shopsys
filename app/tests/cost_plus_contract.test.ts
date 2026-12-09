/**
 * البند 2 — عقد «تكلفة + هامش» (Cost-Plus) — 2026-12-07 (قرار المالك: هامش **لكل فئة**).
 * القاعدة: المستخلص = Σ التكاليف المؤهلة (ح/ 5110) حتى تاريخه × (1 + هامش فئتها) تراكمياً
 * − المستخلصات السابقة الصافية، بسقف اختياري. «غير قابل للفوترة» يستبعد من الفوترة لا من
 * 5110. النوع/الهوامش/السقف لا تتغير بعد أول مستخلص. IFRS 15: تكلفة-إلى-تكلفة على مدى الزمن.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { todayLocalIso } from '../src/core/time.ts'
import {
  CONTRACT_TYPE_LABELS, COST_PLUS_MARGIN_MAX_PERCENT, assertProjectContractFieldsSafe, contractPosition, costPlusMarkupMinor, effectiveContractValue,
  projectContractType, projectCostPlusCeilingMinor, projectCostPlusMargins, validateContractTypeFields,
} from '../src/core/contracting.ts'
import { computeCostPlusBreakdown, costPlusNothingToBillMessage, costPlusProgressPercent, costPlusRecognizedRevenueMinor } from '../src/core/costPlus.ts'

type Kind = 'materials' | 'labor' | 'equipment' | 'subcontract' | 'other'
const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
  useAppStore.setState({ ...app, setup: { ...app.setup, countryCode: 'SA', allowNegativeTreasury: true, vatPercent: 15 } })
  useRawDataStore.setState({ ...original, branches: [], activeBranchId: null, currentUserId: null, customers: [], suppliers: [], projects: [], boqItems: [], projectExtracts: [], projectCosts: [], projectBudgets: [], changeOrders: [], projectSurveys: [], clientAdvances: [], journal: [] })
})
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app) })

/** تاريخ قبل n يوماً من اليوم (YYYY-MM-DD) — كل تواريخ المخزن نسبية حتى لا تعتمد على ساعة الجهاز. */
const daysAgo = (n: number) => { const d = new Date(`${todayLocalIso()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10) }

let seq = 0
function setup(opts: { contractType?: 'unit_rate' | 'lump_sum' | 'cost_plus'; margins?: Partial<Record<Kind, number>>; cap?: number | null } = {}) {
  seq += 1
  const contractType = opts.contractType ?? 'cost_plus'
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: `جهة ${seq}`, phone: '', creditLimitMinor: 0, notes: '' })
  const customer = S().customers.at(-1)!
  S().addSupplier({ ...EMPTY_EXTENDED, nameAr: `مورد ${seq}`, phone: '', notes: '' })
  const supplier = S().suppliers.at(-1)!
  const project = S().addProject({
    nameAr: 'مشروع تكلفة + هامش', clientName: customer.nameAr, clientId: customer.id, contractValueMinor: 500_000, retentionPercent: 0, startDate: daysAgo(60), notes: '',
    contractType, quantityTolerancePercent: 0,
    costPlusMargins: opts.margins ?? (contractType === 'cost_plus' ? { materials: 10, labor: 20 } : null),
    costPlusCeilingMinor: opts.cap ?? null,
  })
  return { project, supplier }
}
const cost = (projectId: number, amountMinor: number, kind: Kind, agoDays: number, supplierId: number) =>
  S().addProjectCost({ projectId, kind, amountMinor, payment: 'credit', supplierId, description: `${kind} ${amountMinor}`, date: daysAgo(agoDays) })
type ExtractArgs = Parameters<ReturnType<typeof S>['addProjectExtract']>[0]
const extract = (args: ExtractArgs) => S().addProjectExtract(args)
const cpExtract = (projectId: number, agoDays = 0, extra: Record<string, unknown> = {}) =>
  extract({ projectId, date: daysAgo(agoDays), description: 'مستخلص تكلفة + هامش', payment: 'credit', vatPercent: 0, costPlus: true, ...extra } as never)

describe('نواة: نوع العقد cost_plus وهوامش الفئات والسقف', () => {
  it('التسمية والتحقق: cost_plus مقبول بهوامش صحيحة، ولا هامش كميات، والمدى 0–200', () => {
    expect(CONTRACT_TYPE_LABELS.cost_plus).toBe('تكلفة + هامش (Cost-Plus)')
    expect(validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { materials: 10, labor: 20 } })).toEqual([])
    expect(validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 5 })).toEqual([expect.stringMatching(/لا يُسعَّر بالكميات/)])
    expect(validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { materials: COST_PLUS_MARGIN_MAX_PERCENT } })).toEqual([])
    expect(validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { materials: COST_PLUS_MARGIN_MAX_PERCENT + 1 } })).toEqual([expect.stringMatching(/بين 0 و200٪/)])
    expect(validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { labor: 12.5 } })).toEqual([expect.stringMatching(/بين 0 و200٪/)])
    expect(validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { labor: -1 } })).toEqual([expect.stringMatching(/بين 0 و200٪/)])
    expect(validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { bogus: 10 } as never })).toEqual([expect.stringMatching(/فئة هامش غير معروفة/)])
    expect(validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: null, costPlusCeilingMinor: -5 })).toEqual([expect.stringMatching(/سقف.*غير صالح/)])
    expect(validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: null, costPlusCeilingMinor: 1.5 })).toEqual([expect.stringMatching(/سقف.*غير صالح/)])
    expect(validateContractTypeFields({ contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: null, costPlusCeilingMinor: 0 })).toEqual([])
  })
  it('الهوامش والسقف لعقد التكلفة + هامش فقط — غيره يرفض أي هامش غير صفري أو سقفاً', () => {
    expect(validateContractTypeFields({ contractType: 'unit_rate', quantityTolerancePercent: 0, costPlusMargins: { materials: 10 } })).toEqual([expect.stringMatching(/تكلفة \+ هامش» فقط/)])
    expect(validateContractTypeFields({ contractType: 'unit_rate', quantityTolerancePercent: 0, costPlusMargins: { materials: 0 } })).toEqual([])
    expect(validateContractTypeFields({ contractType: 'lump_sum', quantityTolerancePercent: 0, costPlusCeilingMinor: 1000 })).toEqual([expect.stringMatching(/السقف التعاقدي يُدخل لعقد/)])
    expect(validateContractTypeFields({ contractType: null, quantityTolerancePercent: 0, costPlusMargins: null, costPlusCeilingMinor: null })).toEqual([])
    expect(validateContractTypeFields({ contractType: 'unit_rate', quantityTolerancePercent: 0, costPlusMargins: 'x' as never })).toEqual([expect.stringMatching(/غير صالحة/)])
  })
  it('القراءة: الغائب صفر، وغير cost_plus لا يقرأ هوامش محفوظة ولا سقفاً', () => {
    const zeros = { materials: 0, labor: 0, equipment: 0, subcontract: 0, other: 0 }
    expect(projectCostPlusMargins({ contractType: 'cost_plus', costPlusMargins: { materials: 15 } })).toEqual({ ...zeros, materials: 15 })
    expect(projectCostPlusMargins({ contractType: 'unit_rate', costPlusMargins: { materials: 15 } })).toEqual(zeros)
    expect(projectCostPlusMargins({ contractType: 'cost_plus', costPlusMargins: null })).toEqual(zeros)
    expect(projectCostPlusMargins({ contractType: 'cost_plus', costPlusMargins: { materials: 7.5 } as never })).toEqual(zeros)
    expect(projectContractType({ contractType: 'cost_plus' })).toBe('cost_plus')
    expect(projectContractType({})).toBe('unit_rate')
    expect(projectCostPlusCeilingMinor({ contractType: 'cost_plus', costPlusCeilingMinor: 250_000 })).toBe(250_000)
    expect(projectCostPlusCeilingMinor({ contractType: 'cost_plus', costPlusCeilingMinor: 0 })).toBeNull()
    expect(projectCostPlusCeilingMinor({ contractType: 'cost_plus' })).toBeNull()
    expect(projectCostPlusCeilingMinor({ contractType: 'lump_sum', costPlusCeilingMinor: 250_000 })).toBeNull()
    expect(costPlusMarkupMinor(1000, 15)).toBe(150)
    expect(costPlusMarkupMinor(-1000, 10)).toBe(-100)
    expect(costPlusMarkupMinor(999, 33)).toBe(330)
  })
  it('حارس اللقطة يرفض هوامش خارج المدى ولا يلمس القديم', () => {
    expect(() => assertProjectContractFieldsSafe({ projects: [{ id: 1, contractValueMinor: 100, contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { materials: 300 } }] })).toThrow(/بين 0 و200.*لقطة غير متطابقة/)
    expect(() => assertProjectContractFieldsSafe({ projects: [{ id: 1, contractValueMinor: 100, contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusMargins: { materials: 10 }, costPlusCeilingMinor: 5000 }, { id: 2, contractValueMinor: 100 }] })).not.toThrow()
    expect(() => assertProjectContractFieldsSafe({ projects: [{ id: 3, contractValueMinor: 100, contractType: 'cost_plus', quantityTolerancePercent: 0, costPlusCeilingMinor: -1 }] })).toThrow(/سقف.*لقطة غير متطابقة/)
  })
})

describe('محرك التكلفة + هامش: نقاء الحساب', () => {
  const project = { contractType: 'cost_plus' as const, costPlusMargins: { materials: 10, labor: 20 }, costPlusCeilingMinor: null }
  const costs = [
    { id: 1, date: '2026-10-05T10:00:00', kind: 'materials' as const, amountMinor: 100_000 },
    { id: 2, date: '2026-10-20T10:00:00', kind: 'labor' as const, amountMinor: 50_000 },
    { id: 3, date: '2026-11-15T10:00:00', kind: 'labor' as const, amountMinor: 30_000 },
    { id: 4, date: '2026-10-01T10:00:00', kind: 'materials' as const, amountMinor: 20_000, nonBillable: true },
    { id: 5, date: '2026-12-01T10:00:00', kind: 'equipment' as const, amountMinor: 9_000 },
  ]
  it('لكل فئة هامشها، و«غير قابل للفوترة» والأحدث من التاريخ مستبعدان', () => {
    const b = computeCostPlusBreakdown({ project, costs, extracts: [], asOfDate: '2026-11-30' })
    expect(b.eligibleMinor).toBe(180_000)
    expect(b.markupMinor).toBe(10_000 + 16_000)
    expect(b.billableMinor).toBe(206_000)
    expect(b.cappedBillableMinor).toBe(206_000)
    expect(b.capAppliedMinor).toBe(0)
    expect(b.priorClaimedMinor).toBe(0)
    expect(b.currentMinor).toBe(206_000)
    expect(b.costIds).toEqual([1, 2, 3])
    expect(b.excludedNonBillableMinor).toBe(20_000)
    expect(b.excludedLaterDatedMinor).toBe(9_000)
    expect(b.capMinor).toBeNull()
    expect(b.asOfDate).toBe('2026-11-30')
    expect(b.categories.map((c) => c.kind)).toEqual(['materials', 'labor', 'equipment', 'subcontract', 'other'])
    expect(b.categories.find((c) => c.kind === 'materials')).toMatchObject({ eligibleMinor: 100_000, marginPercent: 10, markupMinor: 10_000, billableMinor: 110_000, costsCount: 1 })
    expect(b.categories.find((c) => c.kind === 'labor')).toMatchObject({ eligibleMinor: 80_000, marginPercent: 20, markupMinor: 16_000, billableMinor: 96_000, costsCount: 2 })
    expect(b.categories.find((c) => c.kind === 'equipment')).toMatchObject({ eligibleMinor: 0, billableMinor: 0, costsCount: 0 })
    // غير الموسوم (أو false صريح) = الصافي كما دخل 5110؛ والموسوم يُستبعد كله
    expect(computeCostPlusBreakdown({ project, costs: [{ id: 9, date: '2026-10-02', kind: 'materials', amountMinor: 500, nonBillable: false }], extracts: [], asOfDate: '2026-11-30' }).eligibleMinor).toBe(500)
  })
  it('المستخلصات السابقة الصافية (بعد الإشعارات) تُخصم، والسقف يخفّض التراكمي', () => {
    const b = computeCostPlusBreakdown({ project, costs, extracts: [{ id: 7, totals: { grossMinor: 100_000 }, refundedMinor: 20_000 }], asOfDate: '2026-11-30' })
    expect(b.priorClaimedMinor).toBe(80_000)
    expect(b.currentMinor).toBe(126_000)
    const capped = computeCostPlusBreakdown({ project: { ...project, costPlusCeilingMinor: 150_000 }, costs, extracts: [], asOfDate: '2026-11-30' })
    expect(capped.capMinor).toBe(150_000)
    expect(capped.billableMinor).toBe(206_000)
    expect(capped.capAppliedMinor).toBe(56_000)
    expect(capped.cappedBillableMinor).toBe(150_000)
    expect(capped.currentMinor).toBe(150_000)
    const underCap = computeCostPlusBreakdown({ project: { ...project, costPlusCeilingMinor: 900_000 }, costs, extracts: [], asOfDate: '2026-11-30' })
    expect(underCap.capAppliedMinor).toBe(0)
    expect(underCap.cappedBillableMinor).toBe(206_000)
    const reached = computeCostPlusBreakdown({ project: { ...project, costPlusCeilingMinor: 150_000 }, costs, extracts: [{ id: 1, totals: { grossMinor: 150_000 } }], asOfDate: '2026-11-30' })
    expect(reached.currentMinor).toBe(0)
    expect(costPlusNothingToBillMessage(reached)).toMatch(/السقف التعاقدي/)
    expect(costPlusNothingToBillMessage(computeCostPlusBreakdown({ project, costs: [], extracts: [], asOfDate: '2026-11-30' }))).toMatch(/لا تكاليف مؤهلة/)
    expect(costPlusNothingToBillMessage(computeCostPlusBreakdown({ project, costs, extracts: [{ id: 1, totals: { grossMinor: 206_000 } }], asOfDate: '2026-11-30' }))).toMatch(/مستخلصة سابقاً/)
    expect(() => computeCostPlusBreakdown({ project, costs, extracts: [{ id: 1, totals: { grossMinor: 1.5 } }], asOfDate: '2026-11-30' })).toThrow(/غير آمنة/)
  })
  it('مشروع غير cost_plus: هوامش أصفار وبلا سقف — التكلفة تُرحّل كما هي بلا هامش', () => {
    const b = computeCostPlusBreakdown({ project: { contractType: 'unit_rate', costPlusMargins: { materials: 50 }, costPlusCeilingMinor: 1 }, costs, extracts: [], asOfDate: '2026-11-30' })
    expect(b.markupMinor).toBe(0)
    expect(b.billableMinor).toBe(b.eligibleMinor)
    expect(b.capMinor).toBeNull()
    expect(b.categories.every((c) => c.marginPercent === 0)).toBe(true)
    expect(() => computeCostPlusBreakdown({ project, costs, extracts: [], asOfDate: 'bad' })).toThrow(/تاريخ المستخلص غير صالح/)
    expect(() => computeCostPlusBreakdown({ project, costs, extracts: [], asOfDate: '' })).toThrow(/تاريخ المستخلص غير صالح/)
    expect(() => computeCostPlusBreakdown({ project, costs: [{ ...costs[0], amountMinor: 1.5 }], extracts: [], asOfDate: '2026-11-30' })).toThrow(/غير آمن/)
    expect(() => computeCostPlusBreakdown({ project, costs: [{ ...costs[0], amountMinor: NaN }], extracts: [], asOfDate: '2026-11-30' })).toThrow(/غير آمن/)
    const unknownKind = computeCostPlusBreakdown({ project, costs: [{ ...costs[0], kind: 'bogus' as never }], extracts: [], asOfDate: '2026-11-30' })
    expect(unknownKind.categories.find((c) => c.kind === 'other')?.eligibleMinor).toBe(100_000)
  })
  it('IFRS 15 تكلفة-إلى-تكلفة: النسبة من الموازنة (أو غير محددة) والإيراد المعترف به = المؤهلة × (1+هامش)', () => {
    const b = computeCostPlusBreakdown({ project, costs, extracts: [], asOfDate: '2026-11-30' })
    expect(costPlusProgressPercent(b, 0)).toBeNull()
    expect(costPlusProgressPercent(b, -5)).toBeNull()
    expect(costPlusProgressPercent(b, 450_000)).toBe(40)
    expect(costPlusProgressPercent(b, 90_000)).toBe(100)
    // موازنة بنفس نسبة المؤهل (مواد 250k : عمالة 200k) ⇒ الإيراد التقديري 515k × 40٪ = 206k = billable
    expect(costPlusRecognizedRevenueMinor(b, { materials: 250_000, labor: 200_000 })).toBe(206_000)
    expect(costPlusRecognizedRevenueMinor(b, {})).toBeNull()
    expect(costPlusRecognizedRevenueMinor(b, { materials: 0 })).toBeNull()
    const pos = contractPosition({ project: { contractType: 'cost_plus', revenueRecognition: 'over_time', actualHandoverDate: null, contractEffectiveMinor: 500_000 }, billedNetMinor: 206_000, extractsCount: 1 })
    expect(pos).toMatchObject({ basis: 'over_time', status: 'aligned', billedNetMinor: 206_000, recognizedRevenueMinor: 206_000, contractAssetMinor: 0, contractLiabilityMinor: 0 })
    expect(pos.note).toMatch(/التكلفة-إلى-التكلفة/)
    expect(contractPosition({ project: { revenueRecognition: 'over_time', actualHandoverDate: null, contractEffectiveMinor: 500_000 }, billedNetMinor: 206_000, extractsCount: 1 }).note).not.toMatch(/التكلفة-إلى-التكلفة/)
    // بلا أساس اعتراف: لا تخمين — null كما لبقية الأنواع
    expect(contractPosition({ project: { contractType: 'cost_plus', revenueRecognition: null, actualHandoverDate: null, contractEffectiveMinor: 500_000 }, billedNetMinor: 206_000, extractsCount: 1 }).recognizedRevenueMinor).toBeNull()
  })
})

describe('المخزن: مستخلص التكلفة + هامش يُرحّل من التكاليف المؤهلة', () => {
  it('المستخلص = Σ المؤهلة × (1+هامش فئتها) − السابق؛ ولا يُقبل مبلغ ولا بنود ولا علم costPlus لمشروع غير cost_plus', () => {
    const { project, supplier } = setup()
    cost(project.id, 100_000, 'materials', 20, supplier.id)
    cost(project.id, 50_000, 'labor', 10, supplier.id)
    cost(project.id, 20_000, 'materials', 25, supplier.id)
    expect(() => extract({ projectId: project.id, description: 'خطأ', payment: 'credit', vatPercent: 0, grossMinor: 123 } as never)).toThrow(/costPlus/)
    expect(() => extract({ projectId: project.id, description: 'خطأ', payment: 'credit', vatPercent: 0, costPlus: true, grossMinor: 123 } as never)).toThrow(/لا تدخل مبلغاً أو بنوداً/)
    const ex = cpExtract(project.id, 5)
    // مواد 120,000 × 1.1 = 132,000 · عمالة 50,000 × 1.2 = 60,000
    expect(ex.totals.grossMinor).toBe(192_000)
    expect(ex.totals.vatMinor).toBe(0)
    expect(ex.lines).toBeUndefined()
    expect(ex.costPlus).toMatchObject({ version: 1, eligibleMinor: 170_000, markupMinor: 22_000, billableMinor: 192_000, cappedBillableMinor: 192_000, priorClaimedMinor: 0, currentMinor: 192_000, costIds: S().projectCosts.map((c) => c.id) })
    expect(ex.costPlus?.asOfDate).toBe(daysAgo(5))
    const entry = S().journal.find((row) => row.id === ex.journalEntryId)!
    expect(entry.lines.find((l) => l.accountCode === '4107')?.credit).toBe(192_000)
    expect(entry.lines.find((l) => l.accountCode === '1104')?.debit).toBe(192_000)
    // تكلفة أحدث من تاريخ المستخلص لا تدخل؛ وبلا تكاليف جديدة لا مستخلص بنفس التاريخ
    cost(project.id, 40_000, 'labor', 2, supplier.id)
    expect(() => cpExtract(project.id, 5)).toThrow(/مستخلصة سابقاً/)
    const ex2 = cpExtract(project.id, 0)
    expect(ex2.totals.grossMinor).toBe(48_000)
    expect(ex2.costPlus).toMatchObject({ priorClaimedMinor: 192_000, currentMinor: 48_000, eligibleMinor: 210_000, capAppliedMinor: 0 })
    expect(ex2.costPlus?.costIds).toHaveLength(4)
    expect(S().projects.find((p) => p.id === project.id)?.contractType).toBe('cost_plus')
    const { project: std } = setup({ contractType: 'unit_rate' })
    expect(() => extract({ projectId: std.id, description: 'خطأ', payment: 'credit', vatPercent: 0, costPlus: true } as never)).toThrow(/ليس عقد «تكلفة \+ هامش»/)
    const stdEx = extract({ projectId: std.id, description: 'مبلغ', payment: 'credit', vatPercent: 0, grossMinor: 1000 } as never)
    expect(stdEx.totals.grossMinor).toBe(1000)
    expect(stdEx.costPlus).toBeUndefined()
  })

  it('علم «غير قابل للفوترة» يستبعد البند من الفوترة لا من 5110، ويُقفل بعد دخوله في مستخلص', () => {
    const { project, supplier } = setup()
    const c1 = cost(project.id, 100_000, 'materials', 20, supplier.id)
    const c2 = cost(project.id, 50_000, 'labor', 15, supplier.id)
    S().setProjectCostNonBillable(c2.id, true)
    expect(S().projectCosts.find((c) => c.id === c2.id)?.nonBillable).toBe(true)
    expect(S().getProjectProfit(project.id).costsMinor).toBe(150_000) // التكلفة كلها في 5110/الربحية
    expect(S().journal.find((row) => row.id === c2.journalEntryId)?.lines.find((l) => l.accountCode === '5110')?.debit).toBe(50_000)
    S().setProjectCostNonBillable(c2.id, true) // idempotent
    const ex = cpExtract(project.id, 5)
    expect(ex.totals.grossMinor).toBe(110_000)
    expect(ex.costPlus).toMatchObject({ excludedNonBillableMinor: 50_000, currentMinor: 110_000 })
    expect(ex.costPlus?.costIds).toEqual([c1.id])
    expect(() => S().setProjectCostNonBillable(c1.id, true)).toThrow(/دخل في مستخلص تكلفة \+ هامش صادر/)
    expect(S().projectCosts.find((c) => c.id === c1.id)?.nonBillable).toBeUndefined()
    // فك العلم عن بند غير مستخلص يعيده للفوترة في المستخلص التالي
    S().setProjectCostNonBillable(c2.id, false)
    expect(S().projectCosts.find((c) => c.id === c2.id)?.nonBillable).toBeUndefined()
    const ex2 = cpExtract(project.id, 0)
    expect(ex2.totals.grossMinor).toBe(60_000)
    expect(ex2.costPlus?.costIds).toEqual([c1.id, c2.id]) // تراكمي: كل المؤهلة ≤ التاريخ، لا الجديد فقط
    expect(() => S().setProjectCostNonBillable(9999, true)).toThrow(/غير موجود/)
    expect(() => S().setProjectCostNonBillable(c2.id, 'yes' as never)).toThrow(/غير صالح/)
  })

  it('السقف التعاقدي يخفّض التراكمي، وبعده لا مستخلص دون رفع السقف؛ والختامي لا يشترط مساواة قيمة العقد', () => {
    const { project, supplier } = setup({ margins: { materials: 0 }, cap: 120_000 })
    cost(project.id, 100_000, 'materials', 20, supplier.id)
    cost(project.id, 50_000, 'materials', 10, supplier.id)
    const ex = cpExtract(project.id, 5)
    expect(ex.totals.grossMinor).toBe(120_000)
    expect(ex.costPlus).toMatchObject({ capMinor: 120_000, capAppliedMinor: 30_000, cappedBillableMinor: 120_000, billableMinor: 150_000, currentMinor: 120_000 })
    expect(ex.isFinal).toBeFalsy()
    expect(() => cpExtract(project.id, 0)).toThrow(/السقف التعاقدي/)
    expect(() => cpExtract(project.id, 0, { grossMinor: 1 })).toThrow(/لا تدخل مبلغاً/)
    // التعديل المباشر للسقف بعد المستخلص مرفوض (أساس الفوترة مقفل) — الباب: أمر سقف معتمد (1.0.79، اختبار مستقل أدناه)
    expect(() => S().updateProject(project.id, { costPlusCeilingMinor: 200_000 })).toThrow(/لا يتغير نوع العقد/)
    // الختامي بعقد تكلفة + هامش: لا يشترط مساواة الإجمالي بقيمة العقد التقديرية
    const second = setup({ margins: { materials: 0 }, cap: 80_000 })
    cost(second.project.id, 90_000, 'materials', 3, second.supplier.id)
    const final = cpExtract(second.project.id, 0, { isFinal: true })
    expect(final.isFinal).toBe(true)
    expect(final.totals.grossMinor).toBe(80_000)
    expect(() => cpExtract(second.project.id, 0)).toThrow()
  })

  it('تعديل المستخلص بإعادة الاحتساب: تكلفة مؤرخة قبله تدخل، وبلا علم costPlus يُرفض، والقيد الأصلي يُعكس', () => {
    const { project, supplier } = setup({ margins: { materials: 10 } })
    cost(project.id, 100_000, 'materials', 10, supplier.id)
    const ex = cpExtract(project.id)
    expect(ex.totals.grossMinor).toBe(110_000)
    cost(project.id, 50_000, 'materials', 3, supplier.id)
    expect(() => S().editProjectExtract({ extractId: ex.id, vatPercent: 0, payment: 'credit', description: 'تعديل', reason: 'تكلفة فاتت', grossMinor: 999 } as never)).toThrow(/costPlus/)
    const edited = S().editProjectExtract({ extractId: ex.id, vatPercent: 0, payment: 'credit', description: 'تعديل', reason: 'تكلفة فاتت', costPlus: true } as never)
    expect(edited.id).toBe(ex.id)
    expect(edited.extractNumber).toBe(ex.extractNumber)
    expect(edited.totals.grossMinor).toBe(165_000)
    expect(edited.costPlus?.costIds).toHaveLength(2)
    expect(edited.costPlus?.currentMinor).toBe(165_000)
    expect(edited.editReversalEntryId).toBeDefined()
    expect(S().journal.find((row) => row.id === ex.journalEntryId)?.reversedByEntryId).toBe(edited.editReversalEntryId)
    expect(S().journal.find((row) => row.id === edited.journalEntryId)?.lines.find((l) => l.accountCode === '4107')?.credit).toBe(165_000)
    // إعادة التعديل بلا تكاليف جديدة: المستخلص يستثني نفسه من السابق ⇒ القيمة نفسها تُعاد تثبيتها بقيد عكسي جديد
    const again = S().editProjectExtract({ extractId: ex.id, vatPercent: 0, payment: 'credit', description: 'تعديل 2', reason: 'اختبار', costPlus: true } as never)
    expect(again.totals.grossMinor).toBe(165_000)
    expect(again.costPlus?.priorClaimedMinor).toBe(0)
    expect(again.editReversalEntryId).toBeDefined()
    expect(S().projectExtracts.find((row) => row.id === ex.id)?.totals.grossMinor).toBe(165_000)
    expect(S().journal.filter((row) => row.reversesEntryId != null && [ex.journalEntryId, edited.journalEntryId].includes(row.reversesEntryId)).length).toBeGreaterThanOrEqual(2)
    const nonCostPlus = setup({ contractType: 'unit_rate' })
    const stdEx = extract({ projectId: nonCostPlus.project.id, description: 'مبلغ', payment: 'credit', vatPercent: 0, grossMinor: 1000 } as never)
    expect(() => S().editProjectExtract({ extractId: stdEx.id, vatPercent: 0, payment: 'credit', description: 'x', reason: 'x', costPlus: true } as never)).toThrow(/ليس تكلفة \+ هامش/)
    expect(() => S().editProjectExtract({ extractId: ex.id, vatPercent: 0, payment: 'credit', description: 'x', reason: 'x' } as never)).toThrow(/costPlus/)
  })

  it('نوع العقد وهوامشه وسقفه تُعدَّل قبل أول مستخلص (بتحقق كامل) — والحقول تُحفظ كما أُدخلت', () => {
    const { project } = setup()
    S().updateProject(project.id, { costPlusMargins: { materials: 15, labor: 20 }, costPlusCeilingMinor: 900_000 })
    expect(S().projects.find((p) => p.id === project.id)).toMatchObject({ costPlusMargins: { materials: 15, labor: 20 }, costPlusCeilingMinor: 900_000 })
    expect(() => S().updateProject(project.id, { costPlusMargins: { materials: 999, labor: 20 } })).toThrow(/بين 0 و200/)
    expect(() => S().updateProject(project.id, { costPlusCeilingMinor: -1 })).toThrow(/سقف.*غير صالح/)
    S().updateProject(project.id, { contractType: 'unit_rate', costPlusMargins: null, costPlusCeilingMinor: null, quantityTolerancePercent: 0 })
    expect(S().projects.find((p) => p.id === project.id)).toMatchObject({ contractType: 'unit_rate', costPlusMargins: null, costPlusCeilingMinor: null })
    expect(() => S().updateProject(project.id, { costPlusMargins: { materials: 10 } })).toThrow(/تكلفة \+ هامش» فقط/)
    S().updateProject(project.id, { contractType: 'cost_plus', costPlusMargins: { materials: 10 }, costPlusCeilingMinor: null })
    expect(S().projects.find((p) => p.id === project.id)).toMatchObject({ contractType: 'cost_plus', costPlusMargins: { materials: 10 } })
    expect(() => setup({ contractType: 'cost_plus', margins: { materials: 500 } })).toThrow(/بين 0 و200/)
    expect(() => setup({ contractType: 'unit_rate', margins: { materials: 10 } })).toThrow(/تكلفة \+ هامش» فقط/)
    expect(() => setup({ contractType: 'cost_plus', cap: -3 })).toThrow(/سقف.*غير صالح/)
  })
})

describe('المخزن: قفل أساس الفوترة بعد الاستخلص', () => {
  it('بعد مستخلص صادر: تغيير النوع أو الهامش أو السقف مرفوض، وغيرها من الحقول يُقبل', () => {
    const { project, supplier } = setup()
    cost(project.id, 100_000, 'materials', 10, supplier.id)
    cpExtract(project.id)
    expect(() => S().updateProject(project.id, { costPlusMargins: { materials: 12, labor: 20 } })).toThrow(/لا يتغير نوع العقد ولا هوامش/)
    expect(() => S().updateProject(project.id, { costPlusCeilingMinor: 900_000 })).toThrow(/لا يتغير نوع العقد ولا هوامش/)
    expect(() => S().updateProject(project.id, { contractType: 'unit_rate', costPlusMargins: null, costPlusCeilingMinor: null })).toThrow(/لا يتغير نوع العقد ولا هوامش/)
    expect(S().projects.find((p) => p.id === project.id)).toMatchObject({ contractType: 'cost_plus', costPlusMargins: { materials: 10, labor: 20 } })
    expect(() => S().updateProject(project.id, { notes: 'ملاحظة فقط' })).not.toThrow()
    // نفس الهوامش بلا تغيير حقيقي يمرّ (مفاتيح مختلفة الترتيب/الغائب = 0 لا تُعدّ تغييراً)
    expect(() => S().updateProject(project.id, { costPlusMargins: { labor: 20, materials: 10 } })).not.toThrow()
    expect(() => S().updateProject(project.id, { costPlusMargins: { materials: 10, labor: 20, equipment: 0 } })).not.toThrow()
  })
})

describe('المخزن: رفع السقف بعد الاستخلص بأمر تغيير معتمد (1.0.79 — قرار المالك المُفوَّض)', () => {
  const ceilingOrder = (projectId: number, toMinor: number, extra: Record<string, unknown> = {}) =>
    S().addChangeOrder({ projectId, titleAr: 'رفع السقف التعاقدي', amountMinor: 0, date: daysAgo(1), ceilingChangeToMinor: toMinor, ...extra } as never)
  it('أمر السقف: المسودة بلا أثر ⇒ الاعتماد يطبّق السقف الجديد ويُثبت القديم ⇒ المستخلص التالي يأخذ الباقي؛ وقيمة العقد لا تتغير ولا يُستخلَص', () => {
    const { project, supplier } = setup({ margins: { materials: 0 }, cap: 120_000 })
    cost(project.id, 150_000, 'materials', 20, supplier.id)
    expect(cpExtract(project.id, 5).totals.grossMinor).toBe(120_000)
    expect(() => cpExtract(project.id, 0)).toThrow(/السقف التعاقدي/)
    const order = ceilingOrder(project.id, 200_000)
    expect(order).toMatchObject({ status: 'draft', amountMinor: 0, ceilingChange: { fromMinor: 120_000, toMinor: 200_000 } })
    expect(order.quantityChange).toBeUndefined()
    expect(S().projects.find((p) => p.id === project.id)?.costPlusCeilingMinor).toBe(120_000) // المسودة لا تُطبَّق
    expect(() => cpExtract(project.id, 0)).toThrow(/السقف التعاقدي/)
    expect(() => S().setChangeOrderStatus(order.id, 'invoiced')).toThrow(/لا يُستخلَص/)
    S().setChangeOrderStatus(order.id, 'approved')
    expect(S().changeOrders.find((o) => o.id === order.id)).toMatchObject({ status: 'approved', ceilingChange: { fromMinor: 120_000, toMinor: 200_000 } })
    expect(S().projects.find((p) => p.id === project.id)?.costPlusCeilingMinor).toBe(200_000)
    expect(effectiveContractValue(project.contractValueMinor, S().changeOrders.filter((o) => o.projectId === project.id))).toBe(project.contractValueMinor)
    const second = cpExtract(project.id, 0)
    expect(second.totals.grossMinor).toBe(30_000)
    expect(second.costPlus).toMatchObject({ capMinor: 200_000, cappedBillableMinor: 150_000, priorClaimedMinor: 120_000, currentMinor: 30_000 })
    expect(() => cpExtract(project.id, 0)).toThrow()
  })
  it('الحُرّاس: غير cost_plus · مبلغ غير صفر · سقف غير صحيح أو مطابق · هبوط تحت المُفوتر · أمر متقادم بعد تغيّر السقف · مشروع بلا سقف يُحدَّد بأمر', () => {
    const std = setup({ contractType: 'unit_rate' })
    expect(() => ceilingOrder(std.project.id, 100)).toThrow(/لعقد تكلفة \+ هامش فقط/)
    expect(() => S().addChangeOrder({ projectId: std.project.id, titleAr: 'قيمة', amountMinor: 1_000 })).not.toThrow()
    const { project, supplier } = setup({ margins: { materials: 0 }, cap: 120_000 })
    cost(project.id, 150_000, 'materials', 20, supplier.id)
    cpExtract(project.id, 5)
    expect(() => ceilingOrder(project.id, 200_000, { amountMinor: 1_000 })).toThrow(/لا يغيّر قيمة العقد/)
    expect(() => ceilingOrder(project.id, 0)).toThrow(/مبلغ صحيح موجب/)
    expect(() => ceilingOrder(project.id, 120_000)).toThrow(/يطابق السقف الحالي/)
    expect(() => S().addChangeOrder({ projectId: project.id, titleAr: 'بلا مبلغ', amountMinor: 0 })).toThrow(/لا تكون صفراً/)
    const low = ceilingOrder(project.id, 100_000)
    expect(low.status).toBe('draft')
    expect(() => S().setChangeOrderStatus(low.id, 'approved')).toThrow(/أقل من المستخلصات والفواتير التراكمية/)
    expect(S().projects.find((p) => p.id === project.id)?.costPlusCeilingMinor).toBe(120_000)
    const stale = ceilingOrder(project.id, 200_000)
    const applied = ceilingOrder(project.id, 180_000)
    S().setChangeOrderStatus(applied.id, 'approved')
    expect(() => S().setChangeOrderStatus(stale.id, 'approved')).toThrow(/تغيّر السقف منذ إنشاء/)
    expect(S().changeOrders.find((o) => o.id === stale.id)?.status).toBe('draft')
    const open = setup({ margins: { materials: 0 } })
    const firstCap = ceilingOrder(open.project.id, 500_000)
    expect(firstCap.ceilingChange).toEqual({ fromMinor: null, toMinor: 500_000 })
    S().setChangeOrderStatus(firstCap.id, 'approved')
    expect(S().projects.find((p) => p.id === open.project.id)?.costPlusCeilingMinor).toBe(500_000)
    // التعديل المباشر يبقى مرفوضاً بعد الاستخلص ويوجّه إلى أمر السقف
    expect(() => S().updateProject(project.id, { costPlusCeilingMinor: 300_000 })).toThrow(/ارفع السقف بأمر تغيير/)
  })
})
