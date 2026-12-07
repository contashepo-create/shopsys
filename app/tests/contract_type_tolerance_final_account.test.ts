/**
 * نوع العقد (قياسي/مقطوعية) + هامش إعادة قياس الكميات + الحساب الختامي — 2026-12-07.
 * القاعدة: الحصر لا يغيّر قيمة العقد؛ القياسي يُستخلص بالكميات بسعر العقد ويُسمح بتجاوز
 * كميات العقد حتى الهامش دون أمر تغيير (فوقه يلزم أمر)، والمقطوعي بالنسب فقط ولا
 * أوامر تغيير كمية له. الحساب الختامي قراءة: الفعلي × المنفَّذ × غير المنفَّذ/الزائد.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import {
  CONTRACT_TYPE_LABELS, FINAL_ACCOUNT_STATUS_LABELS, QUANTITY_TOLERANCE_MAX_PERCENT, assertProjectContractFieldsSafe,
  effectiveContractValue, finalAccountStatement, projectContractType, projectQuantityTolerancePercent, projectReportCard,
  quantityCeilingMilli, validateContractTypeFields,
} from '../src/core/contracting.ts'
import { computeQuantityExtractLines } from '../src/core/projectExtractQuantity.ts'
import { quantityDraftPreview } from '../src/ui/contracting/extractQuantityDraft.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
beforeEach(() => {
  useAppStore.setState({ ...app, setup: { ...app.setup, countryCode: 'SA', allowNegativeTreasury: true, vatPercent: 15 } })
  useRawDataStore.setState({ ...original, branches: [], activeBranchId: null, currentUserId: null, customers: [], projects: [], boqItems: [], projectExtracts: [], changeOrders: [], projectSurveys: [], clientAdvances: [], journal: [], vouchers: [], clientSettlements: [] })
})
afterEach(() => { useRawDataStore.setState(original); useAppStore.setState(app) })

let customerSeq = 0
function setup(opts: { qty?: number; price?: number; contractType?: 'unit_rate' | 'lump_sum' | null; tolerance?: number } = {}) {
  customerSeq += 1
  const qty = opts.qty ?? 1000, price = opts.price ?? 50
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: `جهة ${customerSeq}`, phone: '', creditLimitMinor: 0, notes: '' })
  const customer = S().customers.at(-1)!
  const project = S().addProject({ nameAr: 'مشروع', clientId: customer.id, clientName: customer.nameAr, contractValueMinor: qty * price, retentionPercent: 0, startDate: '2026-01-01', notes: '', ...(opts.contractType ? { contractType: opts.contractType } : {}), ...(opts.tolerance != null ? { quantityTolerancePercent: opts.tolerance } : {}) })
  const boq = S().addBoqItem({ projectId: project.id, code: '1', descriptionAr: 'دهانات', unit: 'م2', qty, unitPriceMinor: price })
  return { project, boq }
}
const measured = (projectId: number, boqId: number, cumulativeQty: number) =>
  S().addProjectExtract({ projectId, description: 'حصر', payment: 'credit', vatPercent: 0, extractQtyLines: [{ boqItemId: boqId, cumulativeQty }] } as never)

describe('نواة: نوع العقد وهامش الكميات', () => {
  it('التحقق: المقطوعي لا يحمل هامشاً، والهامش محدود، والنوع المجهول مرفوض', () => {
    expect(validateContractTypeFields({ contractType: null, quantityTolerancePercent: 15 })).toEqual([])
    expect(validateContractTypeFields({ contractType: 'unit_rate', quantityTolerancePercent: QUANTITY_TOLERANCE_MAX_PERCENT })).toEqual([])
    expect(validateContractTypeFields({ contractType: 'lump_sum', quantityTolerancePercent: 10 })).toEqual([expect.stringMatching(/مقطوعي/)])
    expect(validateContractTypeFields({ contractType: 'unit_rate', quantityTolerancePercent: 51 })).toEqual([expect.stringMatching(/بين 0 و50/)])
    expect(validateContractTypeFields({ contractType: 'unit_rate', quantityTolerancePercent: 1.5 })).toEqual([expect.stringMatching(/بين 0 و50/)])
    expect(validateContractTypeFields({ contractType: 'cost_plus' as never, quantityTolerancePercent: 0 })).toEqual([expect.stringMatching(/نوع العقد غير معروف/)])
    expect(CONTRACT_TYPE_LABELS.lump_sum).toBe('مقطوعية')
  })

  it('الغياب يعني قياسياً، وهامش المقطوعي صفر دائماً حتى لو حُمل رقماً', () => {
    expect(projectContractType({})).toBe('unit_rate')
    expect(projectContractType({ contractType: null })).toBe('unit_rate')
    expect(projectContractType({ contractType: 'lump_sum' })).toBe('lump_sum')
    expect(projectQuantityTolerancePercent({ quantityTolerancePercent: 15 })).toBe(15)
    expect(projectQuantityTolerancePercent({ contractType: 'lump_sum', quantityTolerancePercent: 15 })).toBe(0)
    expect(projectQuantityTolerancePercent({ contractType: 'unit_rate' })).toBe(0)
  })

  it('السقف = كمية العقد × (1 + الهامش) بالملّي', () => {
    expect(quantityCeilingMilli(1000, 0)).toBe(1_000_000)
    expect(quantityCeilingMilli(1000, 15)).toBe(1_150_000)
    expect(quantityCeilingMilli(1000, undefined)).toBe(1_000_000)
    expect(quantityCeilingMilli(333.333, 20)).toBe(Math.round(333.333 * 1000 * 1.2))
  })

  it('حارس اللقطة يرفض مقطوعياً بهامش كمية أو هامشاً خارج المدى — ولا يلمس القديم', () => {
    expect(() => assertProjectContractFieldsSafe({ projects: [{ id: 1, contractValueMinor: 100, contractType: 'lump_sum', quantityTolerancePercent: 10 }] })).toThrow(/مقطوعي.*لقطة غير متطابقة/)
    expect(() => assertProjectContractFieldsSafe({ projects: [{ id: 1, contractValueMinor: 100, quantityTolerancePercent: 80 }] })).toThrow(/بين 0 و50.*لقطة غير متطابقة/)
    expect(() => assertProjectContractFieldsSafe({ projects: [{ id: 1, contractValueMinor: 100 }, { id: 2, contractValueMinor: 100, contractType: 'unit_rate', quantityTolerancePercent: 15 }] })).not.toThrow()
  })
})

describe('محرك الكميات: الهامش يُوسّع السقف بلا أمر تغيير، وفوقه رسالة تذكر الهامش', () => {
  const items = [{ id: 1, projectId: 1, code: '1', descriptionAr: 'دهانات', unit: 'م2', qty: 1000, unitPriceMinor: 50, progressPercent: 0 }]
  it('بلا هامش: 1000 تمر و1000.001 ترفض', () => {
    expect(computeQuantityExtractLines([{ boqItemId: 1, cumulativeQty: 1000 }], items, []).grossMinor).toBe(50_000)
    expect(() => computeQuantityExtractLines([{ boqItemId: 1, cumulativeQty: 1000.001 }], items, [])).toThrow(/تتجاوز كمية العقد — أصدر/)
  })
  it('بهامش 15٪: 1150 تمر بقيمة 57,500 و1150.001 ترفض بذكر الهامش', () => {
    expect(computeQuantityExtractLines([{ boqItemId: 1, cumulativeQty: 1150 }], items, [], false, 15).grossMinor).toBe(57_500)
    expect(() => computeQuantityExtractLines([{ boqItemId: 1, cumulativeQty: 1150.001 }], items, [], false, 15)).toThrow(/مع هامش 15٪/)
  })
  it('المعاينة في الواجهة تحمل الهامش نفسه', () => {
    const boq = items.map((i) => ({ ...i, estCostMinor: 0 })) as never
    expect(quantityDraftPreview(boq, [], { 1: '1150' }, 'cumulative', false, 15)).toMatchObject({ grossMinor: 57_500, error: '' })
    expect(quantityDraftPreview(boq, [], { 1: '1150' }, 'cumulative', false, 0).error).toMatch(/تتجاوز كمية العقد/)
  })
})

describe('المستودع: النوع يُحفظ ويُتحقق فيه، والمقطوعي لا أوامر كمية له', () => {
  it('الإنشاء والتعديل يرفضان مقطوعياً بهامش، ويحفظان القياسي بهامشه', () => {
    expect(() => S().addProject({ nameAr: 'x', clientName: 'y', contractValueMinor: 1000, retentionPercent: 0, startDate: '2026-01-01', notes: '', contractType: 'lump_sum', quantityTolerancePercent: 10 })).toThrow(/مقطوعي/)
    expect(S().projects).toEqual([])
    const { project } = setup({ tolerance: 15 })
    expect(S().projects[0]).toMatchObject({ quantityTolerancePercent: 15 })
    expect(project.contractType).toBeUndefined()
    expect(() => S().updateProject(project.id, { contractType: 'lump_sum' })).toThrow(/مقطوعي/)
    expect(S().updateProject(project.id, { contractType: 'lump_sum', quantityTolerancePercent: 0 })).toMatchObject({ contractType: 'lump_sum', quantityTolerancePercent: 0 })
  })

  it('المستخلص الكمي: الهامش يُطبَّق من المشروع، والمقطوعي لا يتجاوز 100٪', () => {
    const { project, boq } = setup({ tolerance: 15 })
    expect(measured(project.id, boq.id, 1150).totals.grossMinor).toBe(57_500)
    const second = setup({ qty: 10, price: 100, contractType: 'lump_sum', tolerance: 0 })
    expect(() => measured(second.project.id, second.boq.id, 11)).toThrow(/تتجاوز كمية العقد — أصدر/)
    expect(measured(second.project.id, second.boq.id, 10).totals.grossMinor).toBe(1000)
  })

  it('أمر تغيير كمية: مسموح للقياسي (ينشئ شريحة) ومرفوض للمقطوعي', () => {
    const { project, boq } = setup()
    const order = S().addChangeOrder({ projectId: project.id, titleAr: 'زيادة', amountMinor: 10_000, quantityChange: { originalBoqItemId: boq.id, qty: 200 } })
    S().setChangeOrderStatus(order.id, 'approved')
    const slice = S().boqItems.find((row) => row.quantityChange?.orderId === order.id)!
    expect(slice).toMatchObject({ qty: 200, unitPriceMinor: 50, code: '1 / ' + order.number })
    expect(effectiveContractValue(project.contractValueMinor, S().changeOrders)).toBe(60_000)
    // بعدها تُستخلص الشريحة بكامل الكميات
    expect(measured(project.id, boq.id, 1000).totals.grossMinor).toBe(50_000)
    expect(measured(project.id, slice.id, 200).totals.grossMinor).toBe(10_000)

    const lump = setup({ contractType: 'lump_sum' })
    expect(() => S().addChangeOrder({ projectId: lump.project.id, titleAr: 'زيادة', amountMinor: 10_000, quantityChange: { originalBoqItemId: lump.boq.id, qty: 200 } })).toThrow(/مقطوعي/)
    // أمر بالقيمة لنطاق جديد مسموح للمقطوعي
    expect(S().addChangeOrder({ projectId: lump.project.id, titleAr: 'نطاق إضافي', amountMinor: 10_000 }).status).toBe('draft')
  })
})

describe('الحساب الختامي — قراءة من المستخلصات الصافية', () => {
  it('الحالات الأربع وأوامر التغيير والنِسب', () => {
    const base = { contractOriginalMinor: 100_000, retentionHeldMinor: 0, retentionReleasedMinor: 0, advancesRemainingMinor: 0 }
    expect(finalAccountStatement({ ...base, contractEffectiveMinor: 100_000, executedNetMinor: 0 })).toMatchObject({ status: 'not_started', unexecutedMinor: 100_000, overExecutedMinor: 0, changeOrdersMinor: 0, executedPercent: 0 })
    expect(finalAccountStatement({ ...base, contractEffectiveMinor: 100_000, executedNetMinor: 100_000 })).toMatchObject({ status: 'balanced', unexecutedMinor: 0, executedPercent: 100 })
    expect(finalAccountStatement({ ...base, contractEffectiveMinor: 120_000, executedNetMinor: 90_000 })).toMatchObject({ status: 'under_executed', unexecutedMinor: 30_000, changeOrdersMinor: 20_000, executedPercent: 75 })
    expect(finalAccountStatement({ ...base, contractEffectiveMinor: 100_000, executedNetMinor: 110_000 })).toMatchObject({ status: 'over_executed', overExecutedMinor: 10_000, executedPercent: 110 })
    // عقد بلا قيمة: لا قسمة على صفر
    expect(finalAccountStatement({ ...base, contractOriginalMinor: 0, contractEffectiveMinor: 0, executedNetMinor: 0 }).executedPercent).toBe(0)
    expect(FINAL_ACCOUNT_STATUS_LABELS.over_executed).toMatch(/أمر تغيير/)
  })

  it('بطاقة التقرير تحمل الحساب الختامي متسقاً مع الربحية والعقد الفعلي', () => {
    const { project, boq } = setup({ tolerance: 15 })
    measured(project.id, boq.id, 800)
    const card = projectReportCard(S().projects[0], S().projectExtracts.map((e) => ({ grossMinor: e.totals.grossMinor, vatMinor: 0, retentionMinor: 0, date: e.date })), [], 0, [], [])
    expect(card.finalAccount).toMatchObject({ contractOriginalMinor: 50_000, contractEffectiveMinor: 50_000, executedNetMinor: 40_000, unexecutedMinor: 10_000, overExecutedMinor: 0, executedPercent: 80, status: 'under_executed', changeOrdersMinor: 0 })
    expect(card.finalAccount.executedNetMinor).toBe(card.extractedMinor)
  })
})
