import { describe, expect, it } from 'vitest'
import { allItemRevenueRows, abcAnalysis, type SaleDoc, type SaleReturnDoc } from '../src/core/reports.ts'
import { computeTotals, type CartLine } from '../src/core/pos.ts'
import { FinancialDataReviewError } from '../src/core/financialDataReview.ts'

const period = { from: '2026-01-01', to: '2026-01-31' }
const line = (itemId: number, price: number, cost: number, qty = 1): CartLine => ({ itemId, nameAr: `صنف ${itemId}`, qty, unitPriceMinor: price, unitCostMinor: cost, discountPercent: 0, soldByWeight: false })
const sale = (lines: CartLine[], taxPercent = 0, inclusive = false): SaleDoc => ({ id: 1, invoiceNumber: 'S1', date: '2026-01-05', payment: 'cash', customerId: null, lines, totals: computeTotals(lines, 0, taxPercent, inclusive, 2), roundingVersion: 2 })

describe('مطابقة التحليل التقديري للأصناف مع المستندات', () => {
  it('يحافظ على كل هللة من صافي المستند ويستخدم تكلفة السطر المثبتة وإجمالي السعر المثبت', () => {
    const doc = sale([{ ...line(1, 100, 500), lineTotalOverrideMinor: 1, costTotalMinor: 2 }, line(2, 1, 0), line(3, 1, 0)])
    // A document-level discount leaves two minor units to distribute across three equal lines.
    doc.totals = { ...doc.totals, totalMinor: 2, netMinor: 2, taxBaseMinor: 2, discountMinor: 1 }
    const rows = allItemRevenueRows([doc], [], period)
    expect(rows.map(row => row.revenueMinor)).toEqual([1, 1, 0])
    expect(rows.reduce((sum, row) => sum + row.revenueMinor, 0)).toBe(2)
    expect(rows.find(row => row.itemId === 1)?.cogsMinor).toBe(2)
  })
  it('يجمع سطور تكلفة الصنف المجزأة قبل التقريب ويطرح تكلفة المرتجع المثبتة', () => {
    const doc = sale([line(1, 10, 1, 0.5), line(1, 10, 1, 0.5)])
    const returned = [{ ...line(1, 10, 1, 0.5), costTotalMinor: 0 }]
    const ret: SaleReturnDoc = { id: 2, date: '2026-01-06', saleId: 1, lines: returned, totals: computeTotals(returned, 0, 0, false, 2) }
    const [row] = allItemRevenueRows([doc], [ret], period)
    expect(row).toMatchObject({ qty: 0.5, revenueMinor: 5, cogsMinor: 1, profitMinor: 4 })
  })
  it('يصون صافي مستند ضريبة مختلطة شاملة لكنه لا يدعي دقة توزيع الضريبة لكل صنف', () => {
    const doc = sale([{ ...line(1, 115, 0), vatPercentOverride: 15 }, { ...line(2, 100, 0), vatPercentOverride: 0 }], 15, true)
    const rows = allItemRevenueRows([doc], [], period)
    expect(rows.reduce((sum, row) => sum + row.revenueMinor, 0)).toBe(doc.totals.totalMinor - doc.totals.taxMinor)
    expect(abcAnalysis([doc], [], period)).toHaveLength(2)
  })
  it('يحجب مستنداً لا تطابق تكلفته السطور أو لا أساس لتوزيع صافي إيراده', () => {
    const badCost = sale([line(1, 100, 5)])
    badCost.totals.cogsMinor = 9
    expect(() => allItemRevenueRows([badCost], [], period)).toThrow(FinancialDataReviewError)
    const noBasis = sale([line(1, 0, 0)])
    noBasis.totals.totalMinor = 5
    expect(() => allItemRevenueRows([noBasis], [], period)).toThrow(FinancialDataReviewError)
  })
})
