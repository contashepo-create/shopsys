/**
 * البند 7 (متابعة 2) — حارس «تاريخ الترحيل لا يكون في المستقبل» على مصادر الترحيل غير المحروسة
 * (الفجوة 5 في «مراجعة المشاريع وضريبة السعودية»: «لم تُراجع كل مصادر الترحيل»).
 * المسح الشامل أثبت بالتجربة أن خمسة مسارات تقبل تاريخاً مستقبلياً وترحّل القيد به — بينما السنة المقفلة
 * مرفوضة فيها جميعاً (ledgerGuard) وكل مسار آخر يرفض المستقبل («تاريخ الفاتورة لا يكون في المستقبل»):
 *   postManualEntry · disposeAsset · settlePurchaseExpensePayable · addProjectCost · postProduction
 * القيد المستقبلي لا تراه التقارير (date <= to) ولا كشوف الأطراف، فيظهر النظام «متوازناً» بينما المال
 * تحرّك فعلاً. المستند الذي وقع يُرحَّل بتاريخ وقوعه: اليوم أو قبله.
 * يثبت أن:
 *  ① كل مسار من الخمسة بتاريخ مستقبلي (غداً) → رفض برسالة تسمّي التاريخين وتذكر «لا يكون في المستقبل»، وبلا أثر
 *     (لا قيد ولا مستند) — بلا سنوات مالية وداخل سنة مفتوحة 2026 + مقفلة 2025 سواء؛
 *  ② تاريخ صيغة غير صالح على المسار الذي لا يفحص الصيغة سابقاً (سداد الاستحقاق) → رفض «غير صالح»؛
 *  ③ اليوم والأمس (داخل السنة المفتوحة) → مقبولان والقيد بتاريخهما؛
 *  ④ السنة المقفلة ما زالت مرفوضة (لم يُضعف الحارس الجديد حارس الفترة)؛
 *  ⑤ الحارس المشترك موجود في المستودع ومستدعى من المسارات الخمسة (منع إزالة صامتة).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const TODAY = new Date(2026, 11, 3, 12) // 2026-12-03
const TODAY_ISO = '2026-12-03', YESTERDAY = '2026-12-02', TOMORROW = '2026-12-04', FAR_FUTURE = '2027-03-15', CLOSED_DAY = '2025-06-30'
const YEARS_CLOSED_2025_OPEN_2026 = [
  { id: 1, nameAr: '2025', startDate: '2025-01-01', endDate: '2025-12-31', status: 'closed' as const },
  { id: 2, nameAr: '2026', startDate: '2026-01-01', endDate: '2026-12-31', status: 'open' as const },
]
const rawItem = { id: 1, nameAr: 'خامة', sku: 'RAW', barcodes: [] as string[], categoryId: 1, baseUnit: 'كجم', extraUnits: [] as never[], costMinor: 100, stockQty: 100, priceMinor: 150, minQty: 0, trackExpiry: false, trackSerial: false, warrantyMonths: 0, soldByWeight: false, variantColors: [] as string[], variantSizes: [] as string[], isActive: true, isService: false }
const productItem = { ...rawItem, id: 2, nameAr: 'منتج', sku: 'FIN', stockQty: 0, costMinor: 0 }
const seedItem = { id: 901, nameAr: 'صنف اختبار', sku: 'PER-901', barcodes: [] as string[], categoryId: 1, baseUnit: 'قطعة', extraUnits: [] as never[], costMinor: 0, stockQty: 0, priceMinor: 20000, minQty: 0, trackExpiry: false, trackSerial: false, warrantyMonths: 0, isActive: true }

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(TODAY)
  const setup = { ...app.setup, completed: true, countryCode: 'SA', activityId: 'grocery' as const, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false, vatPercent: 15, taxRegistrationStatus: 'registered' as const }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({
    ...original, currentUserId: null, activeBranchId: null, branches: [], employees: [], projects: [], projectCosts: [], assets: [], purchases: [], purchaseReturns: [], purchaseExpensePayables: [], purchaseExpenseReversals: [], vehicleCostEntries: [], productionOrders: [], transfers: [], sales: [], saleReturns: [], vouchers: [], batches: [], recipes: [], journal: [],
    customers: [], suppliers: [{ id: 801, nameAr: 'مورد اختبار', phone: '', notes: '', openingBalanceMinor: 0 } as never],
    items: [structuredClone(rawItem), structuredClone(productItem), { ...seedItem }] as never,
    warehouses: [{ id: 1, nameAr: 'الرئيسي', code: 'MAIN', isMain: true }, { id: 2, nameAr: 'منتج تام', code: 'FIN', isMain: false }] as never,
    treasuries: [{ code: '1101', nameAr: 'الخزينة', kind: 'cash', openingBalanceMinor: 5_000_000, isDefault: true }, { code: '1102', nameAr: 'البنك', kind: 'bank', openingBalanceMinor: 5_000_000 }] as never,
  })
})
afterEach(() => { vi.useRealTimers() })

const journalDates = () => S().journal.map((row) => row.date)
const futurePattern = (label: string) => new RegExp(`${label} لا يكون في المستقبل \\(${'\\d{4}-\\d{2}-\\d{2}'} بعد اليوم ${TODAY_ISO}\\)`)
const closedPattern = /مقفلة/

describe.each([['بلا سنوات مالية', []], ['سنة مقفلة 2025 + مفتوحة 2026', YEARS_CLOSED_2025_OPEN_2026]] as const)('حارس المستقبل على مصادر الترحيل — %s', (_label, years) => {
  beforeEach(() => { useAppStore.setState({ ...useAppStore.getState(), fiscalYears: years as never }) })

  it('① القيد اليدوي بتاريخ مستقبلي → رفض بلا أثر؛ اليوم والأمس مقبولان بتاريخهما', () => {
    const lines = [{ accountCode: '1101', debit: 100, credit: 0 }, { accountCode: '3101', debit: 0, credit: 100 }]
    const post = (date: string) => S().postManualEntry({ date, description: 'قيد', lines })
    for (const d of [TOMORROW, FAR_FUTURE]) {
      const before = JSON.stringify(S().journal)
      expect(() => post(d)).toThrow(futurePattern('تاريخ القيد اليدوي'))
      expect(JSON.stringify(S().journal), d).toBe(before)
    }
    expect(post(TODAY_ISO).date).toBe(TODAY_ISO)
    expect(post(YESTERDAY).date).toBe(YESTERDAY)
    expect(journalDates()).toEqual([TODAY_ISO, YESTERDAY])
  })

  it('② استبعاد أصل بتاريخ مستقبلي → رفض وبلا قيد استبعاد؛ اليوم → مقبول بتاريخ اليوم', () => {
    const asset = S().addAsset({ nameAr: 'جهاز', costMinor: 50000, salvageMinor: 0, lifeMonths: 60, paidMinor: 0, supplierId: null, treasury: '1101', notes: '', funding: 'capital' })
    const before = JSON.stringify({ a: S().assets, j: S().journal })
    for (const d of [TOMORROW, FAR_FUTURE]) {
      expect(() => S().disposeAsset({ assetId: asset.id, mode: 'scrap', proceedsMinor: 0, reason: 'خردة', date: d })).toThrow(futurePattern('تاريخ الاستبعاد'))
      expect(JSON.stringify({ a: S().assets, j: S().journal }), d).toBe(before)
    }
    expect(S().assets[0].disposal).toBeUndefined()
    const done = S().disposeAsset({ assetId: asset.id, mode: 'scrap', proceedsMinor: 0, reason: 'خردة', date: TODAY_ISO })
    expect(done.disposal?.date).toBe(TODAY_ISO)
    expect(S().journal.at(-1)!.sourceType).toBe('asset_disposal')
    expect(S().journal.at(-1)!.date).toBe(TODAY_ISO)
  })

  it('③ سداد استحقاق مصروف شراء بتاريخ مستقبلي أو صيغة غير صالحة → رفض وبلا سند؛ اليوم → مقبول', () => {
    const purchase = S().postPurchase({ supplierId: 801, date: YESTERDAY, lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000, warehouseId: 1 }], expenses: [{ nameAr: 'خدمة', amountMinor: 5000, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة خدمات', payableAccountCode: '2117' }], paidMinor: 0, treasury: '1101', warehouseId: 1, inputVatMinor: 0, purchaseExpenseTaxRecoverable: true, notes: '' })
    const payable = S().purchaseExpensePayables.find((row) => row.purchaseId === purchase.id)!
    expect(payable.status).toBe('open')
    const before = JSON.stringify({ p: S().purchaseExpensePayables, j: S().journal, v: S().vouchers })
    for (const d of [TOMORROW, FAR_FUTURE]) {
      expect(() => S().settlePurchaseExpensePayable({ payableId: payable.id, amountMinor: 5000, treasury: '1101', date: d })).toThrow(futurePattern('تاريخ سداد الاستحقاق'))
      expect(JSON.stringify({ p: S().purchaseExpensePayables, j: S().journal, v: S().vouchers }), d).toBe(before)
    }
    expect(() => S().settlePurchaseExpensePayable({ payableId: payable.id, amountMinor: 5000, treasury: '1101', date: '2026-13-45' })).toThrow(/تاريخ سداد الاستحقاق غير صالح/)
    expect(JSON.stringify({ p: S().purchaseExpensePayables, j: S().journal, v: S().vouchers })).toBe(before)
    const settled = S().settlePurchaseExpensePayable({ payableId: payable.id, amountMinor: 5000, treasury: '1101', date: TODAY_ISO })
    expect(settled.status).toBe('paid')
    expect(S().journal.at(-1)!.date).toBe(TODAY_ISO)
    expect(S().vouchers.at(-1)!.date).toBe(TODAY_ISO)
  })

  it('④ تكلفة مشروع (نقداً) بتاريخ مستقبلي → رفض وبلا سجل تكلفة؛ اليوم → مقبول', () => {
    const project = S().addProject({ nameAr: 'مشروع', clientName: '', contractValueMinor: 100000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
    const before = JSON.stringify({ c: S().projectCosts, j: S().journal })
    for (const d of [TOMORROW, FAR_FUTURE]) {
      expect(() => S().addProjectCost({ projectId: project.id, amountMinor: 5000, payment: 'cash', paidMinor: 5000, treasury: '1102', description: 'تكلفة', date: d })).toThrow(futurePattern('تاريخ تكلفة المشروع'))
      expect(JSON.stringify({ c: S().projectCosts, j: S().journal }), d).toBe(before)
    }
    const cost = S().addProjectCost({ projectId: project.id, amountMinor: 5000, payment: 'cash', paidMinor: 5000, treasury: '1102', description: 'تكلفة', date: TODAY_ISO })
    expect(cost.date.slice(0, 10)).toBe(TODAY_ISO)
    expect(S().journal.at(-1)!.date).toBe(TODAY_ISO)
  })

  it('⑤ التصنيع بتاريخ مستقبلي → رفض وبلا قيد ولا مخزون ناتج؛ اليوم والأمس مقبولان', () => {
    const produce = (date: string) => S().postProduction({ productItemId: 2, producedQty: 2, ingredients: [{ itemId: 1, qty: 2 }], ingredientWarehouseId: 1, outputWarehouseId: 2, date })
    const before = JSON.stringify({ i: S().items, b: S().batches, j: S().journal })
    for (const d of [TOMORROW, FAR_FUTURE]) {
      expect(() => produce(d)).toThrow(futurePattern('تاريخ التصنيع'))
      expect(JSON.stringify({ i: S().items, b: S().batches, j: S().journal }), d).toBe(before)
    }
    produce(TODAY_ISO)
    expect(S().journal.at(-1)!.date).toBe(TODAY_ISO)
    expect(S().journal.at(-1)!.sourceType).toBe('production')
    produce(YESTERDAY)
    expect(S().journal.at(-1)!.date).toBe(YESTERDAY)
    expect(journalDates()).toEqual([TODAY_ISO, YESTERDAY])
  })
})

describe('حارس المستقبل لا يُضعف حارس السنة المقفلة', () => {
  beforeEach(() => { useAppStore.setState({ ...useAppStore.getState(), fiscalYears: YEARS_CLOSED_2025_OPEN_2026 as never }) })

  it('⑥ تاريخ داخل السنة المقفلة → ما زال مرفوضاً في المسارات الخمسة', () => {
    expect(() => S().postManualEntry({ date: CLOSED_DAY, description: 'قيد', lines: [{ accountCode: '1101', debit: 100, credit: 0 }, { accountCode: '3101', debit: 0, credit: 100 }] })).toThrow(closedPattern)
    const asset = S().addAsset({ nameAr: 'جهاز', costMinor: 50000, salvageMinor: 0, lifeMonths: 60, paidMinor: 0, supplierId: null, treasury: '1101', notes: '', funding: 'capital' })
    expect(() => S().disposeAsset({ assetId: asset.id, mode: 'scrap', proceedsMinor: 0, reason: 'خردة', date: CLOSED_DAY })).toThrow(closedPattern)
    const purchase = S().postPurchase({ supplierId: 801, date: YESTERDAY, lines: [{ itemId: 901, qty: 1, unitPriceMinor: 10000, warehouseId: 1 }], expenses: [{ nameAr: 'خدمة', amountMinor: 5000, method: 'value', paidBy: 'payable', costTreatment: 'period', beneficiaryName: 'شركة خدمات', payableAccountCode: '2117' }], paidMinor: 0, treasury: '1101', warehouseId: 1, inputVatMinor: 0, purchaseExpenseTaxRecoverable: true, notes: '' })
    const payable = S().purchaseExpensePayables.find((row) => row.purchaseId === purchase.id)!
    expect(() => S().settlePurchaseExpensePayable({ payableId: payable.id, amountMinor: 5000, treasury: '1101', date: CLOSED_DAY })).toThrow(closedPattern)
    const project = S().addProject({ nameAr: 'مشروع', clientName: '', contractValueMinor: 100000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
    expect(() => S().addProjectCost({ projectId: project.id, amountMinor: 5000, payment: 'cash', paidMinor: 5000, treasury: '1102', description: 'تكلفة', date: CLOSED_DAY })).toThrow(closedPattern)
    expect(() => S().postProduction({ productItemId: 2, producedQty: 2, ingredients: [{ itemId: 1, qty: 2 }], ingredientWarehouseId: 1, outputWarehouseId: 2, date: CLOSED_DAY })).toThrow(closedPattern)
    expect(S().journal.every((row) => row.date >= '2026-01-01')).toBe(true)
  })
})

describe('⑦ الحارس المشترك مثبت في المستودع ومستدعى من المسارات الخمسة', () => {
  it('التعريف موجود ومستدعى خمس مرات بأسماء المسارات', () => {
    const src = readFileSync(join(process.cwd(), 'src/data/repo.ts'), 'utf8')
    // 2026-12-14: أربعة من المسارات انتقلت إلى الحارس الأشمل assertDocumentPostingDate (صالح + ليس مستقبلًا + ليس سنة مقفلة)
    expect(src).toMatch(/function assertPostingDateNotFuture\(label: string, date: string\): void \{/)
    expect(src).toMatch(/function assertDocumentPostingDate\(state: DataState, date: string, label: string\): void \{/)
    for (const label of ['القيد اليدوي', 'سداد الاستحقاق', 'تكلفة المشروع', 'التصنيع', 'الاستبعاد']) {
      expect(src, label).toMatch(new RegExp(`(?:assertPostingDateNotFuture\\('(?:تاريخ )?${label}', |assertDocumentPostingDate\\(state, [^,]+, '(?:تاريخ )?${label}'\\))`))
    }
    expect((src.match(/assertPostingDateNotFuture\('/g) ?? []).length + (src.match(/assertDocumentPostingDate\(state, /g) ?? []).length).toBeGreaterThanOrEqual(5)
  })
})
